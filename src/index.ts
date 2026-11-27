/**
 * Plaid-yen — a fictional, Adyen-Checkout-compatible payment simulator for demos.
 *
 * Mimics the subset of the Checkout API v71 used by the adyen-payments commerce app:
 *   POST /v71/paymentMethods, /v71/payments, /v71/payments/details
 * Hosted test pages for 3DS challenge, PayPal and Klarna (approve/decline),
 * and Standard-webhook delivery (Basic auth + HMAC-SHA256) a few seconds later.
 *
 * Test cards (Adyen-style "test_" prefix for unencrypted numbers):
 *   4111 1111 1111 1111  → Authorised
 *   4000 0000 0000 0002  → Refused
 *   4212 3456 7891 0006  → 3DS challenge (approve/decline on hosted page)
 */
import { DurableObject } from 'cloudflare:workers';
import { LOGO_MARK, LOGO_WORDMARK, TARTAN_TILE, esc, page } from './brand';

export interface Env {
	STORE: DurableObjectNamespace<PaymentStore>;
	API_KEY: string;
	MERCHANT_ACCOUNT?: string;
	WEBHOOK_URL?: string;
	WEBHOOK_USER?: string;
	WEBHOOK_PASSWORD?: string;
	HMAC_KEY?: string;
	WEBHOOK_DELAY_MS?: string;
	/** Direct mode: post to the adyen-notify custom API instead of WEBHOOK_URL (MRT's edge blocks Worker traffic). */
	NOTIFY_URL?: string;
	AM_CLIENT_ID?: string;
	AM_CLIENT_SECRET?: string;
	AM_TENANT?: string;
}

interface Tx {
	pspReference: string;
	merchantReference: string;
	merchantAccount: string;
	amount: { value: number; currency: string };
	method: string;
	brand?: string;
	last4?: string;
	shopperEmail?: string;
	resultCode: string;
	returnUrl?: string;
	redirectToken?: string;
	createdAt: string;
	updatedAt: string;
	webhook?: { status: number | string; at: string; detail?: string };
}

const json = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), {
		status,
		headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' },
	});

const adyenError = (status: number, errorCode: string, message: string) =>
	json({ status, errorCode, message, errorType: status === 401 ? 'security' : 'validation' }, status);

const rand = (n: number) => {
	const a = new Uint8Array(n);
	crypto.getRandomValues(a);
	return a;
};
const pspRef = () => Array.from(rand(16), (b) => (b % 36).toString(36).toUpperCase()).join('');
const token = () => btoa(String.fromCharCode(...rand(24))).replace(/[+/=]/g, (c) => ({ '+': '-', '/': '_', '=': '' })[c]!);

function cardBrand(num: string): string {
	if (/^4/.test(num)) return 'visa';
	if (/^(5[1-5]|2[2-7])/.test(num)) return 'mc';
	if (/^3[47]/.test(num)) return 'amex';
	return 'visa';
}

async function hmacSign(item: Record<string, any>, hexKey: string): Promise<string> {
	const s = [
		item.pspReference,
		item.originalReference ?? '',
		item.merchantAccountCode,
		item.merchantReference,
		item.amount.value,
		item.amount.currency,
		item.eventCode,
		item.success,
	].join(':');
	const keyBytes = new Uint8Array(hexKey.match(/.{2}/g)!.map((h) => parseInt(h, 16)));
	const key = await crypto.subtle.importKey('raw', keyBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
	const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(s)));
	return btoa(String.fromCharCode(...sig));
}

export class PaymentStore extends DurableObject<Env> {
	async put(tx: Tx) {
		await this.ctx.storage.put(`tx:${tx.pspReference}`, tx);
		if (tx.redirectToken) await this.ctx.storage.put(`tok:${tx.redirectToken}`, tx.pspReference);
	}
	async get(psp: string): Promise<Tx | undefined> {
		return this.ctx.storage.get<Tx>(`tx:${psp}`);
	}
	async byToken(tok: string): Promise<Tx | undefined> {
		const psp = await this.ctx.storage.get<string>(`tok:${tok}`);
		return psp ? this.get(psp) : undefined;
	}
	async list(limit = 100): Promise<Tx[]> {
		const m = await this.ctx.storage.list<Tx>({ prefix: 'tx:' });
		return [...m.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, limit);
	}
	async queueWebhook(psp: string, success: boolean) {
		const delay = Number(this.env.WEBHOOK_DELAY_MS ?? 4000);
		const q = (await this.ctx.storage.get<{ psp: string; success: boolean; due: number }[]>('queue')) ?? [];
		q.push({ psp, success, due: Date.now() + delay });
		await this.ctx.storage.put('queue', q);
		const cur = await this.ctx.storage.getAlarm();
		const next = Math.min(...q.map((x) => x.due));
		if (!cur || cur > next) await this.ctx.storage.setAlarm(next);
	}
	async alarm() {
		const q = (await this.ctx.storage.get<{ psp: string; success: boolean; due: number }[]>('queue')) ?? [];
		const now = Date.now();
		const due = q.filter((x) => x.due <= now);
		const rest = q.filter((x) => x.due > now);
		for (const job of due) {
			const tx = await this.get(job.psp);
			if (!tx) continue;
			const result = await this.deliver(tx, job.success);
			if (result === 'retry' ) rest.push({ ...job, due: now + 30_000 });
		}
		await this.ctx.storage.put('queue', rest);
		if (rest.length) await this.ctx.storage.setAlarm(Math.min(...rest.map((x) => x.due)));
	}
	private async deliver(tx: Tx, success: boolean): Promise<'ok' | 'retry' | 'skip'> {
		const { WEBHOOK_URL, WEBHOOK_USER, WEBHOOK_PASSWORD, HMAC_KEY } = this.env;
		if (!WEBHOOK_URL) {
			tx.webhook = { status: 'not configured', at: new Date().toISOString() };
			await this.put(tx);
			return 'skip';
		}
		const item: Record<string, any> = {
			pspReference: tx.pspReference,
			merchantAccountCode: tx.merchantAccount,
			merchantReference: tx.merchantReference,
			amount: tx.amount,
			eventCode: 'AUTHORISATION',
			eventDate: new Date().toISOString(),
			success: String(success),
			paymentMethod: tx.brand ?? tx.method,
			reason: success ? `${tx.last4 ? `000000:${tx.last4}:03/2030` : ''}` : 'Refused',
			operations: ['CANCEL', 'CAPTURE', 'REFUND'],
			additionalData: {} as Record<string, string>,
		};
		if (HMAC_KEY) item.additionalData.hmacSignature = await hmacSign(item, HMAC_KEY);
		const headers: Record<string, string> = {
			'content-type': 'application/json',
			'user-agent': 'Plaid-yen-Notifications/1.0 (Adyen HttpPost compatible)',
			accept: '*/*',
		};
		if (WEBHOOK_USER) headers.authorization = `Basic ${btoa(`${WEBHOOK_USER}:${WEBHOOK_PASSWORD ?? ''}`)}`;
		let status: number | string;
		let detail = '';
		try {
			const { NOTIFY_URL, AM_CLIENT_ID, AM_CLIENT_SECRET, AM_TENANT } = this.env;
			let res: Response;
			if (NOTIFY_URL && AM_CLIENT_ID && AM_CLIENT_SECRET && AM_TENANT) {
				const tok = await fetch('https://account.demandware.com/dwsso/oauth2/access_token', {
					method: 'POST',
					headers: {
						authorization: `Basic ${btoa(`${AM_CLIENT_ID}:${AM_CLIENT_SECRET}`)}`,
						'content-type': 'application/x-www-form-urlencoded',
					},
					body: new URLSearchParams({ grant_type: 'client_credentials', scope: `SALESFORCE_COMMERCE_API:${AM_TENANT} c_notify_rw` }),
				});
				if (!tok.ok) throw new Error(`AM token ${tok.status}`);
				const { access_token } = (await tok.json()) as { access_token: string };
				res = await fetch(NOTIFY_URL, {
					method: 'POST',
					headers: { authorization: `Bearer ${access_token}`, 'content-type': 'application/json' },
					body: JSON.stringify({ notificationData: item }),
				});
				status = res.ok ? 200 : res.status;
			} else {
				res = await fetch(WEBHOOK_URL, {
					method: 'POST',
					headers,
					body: JSON.stringify({ live: 'false', notificationItems: [{ NotificationRequestItem: item }] }),
				});
				status = res.status;
			}
			if (status !== 200) detail = (await res.text()).slice(0, 200);
		} catch (e) {
			status = `error: ${String(e)}`;
		}
		tx.webhook = { status, at: new Date().toISOString(), ...(detail ? { detail } : {}) };
		await this.put(tx);
		return status === 200 ? 'ok' : 'retry';
	}
}

const SUPPORTED_CURRENCIES = ['USD', 'EUR'];

const PAYMENT_METHODS = {
	paymentMethods: [
		{ type: 'scheme', name: 'Cards', brands: ['visa', 'mc', 'amex'] },
		{ type: 'paypal', name: 'PayPal' },
		{ type: 'klarna', name: 'Pay later with Klarna' },
	],
};

function fmt(a: { value: number; currency: string }) {
	const exp = new Intl.NumberFormat('en', { style: 'currency', currency: a.currency }).resolvedOptions().maximumFractionDigits ?? 2;
	return new Intl.NumberFormat(a.currency === 'EUR' ? 'de-DE' : 'en-US', { style: 'currency', currency: a.currency }).format(a.value / 10 ** exp);
}

async function handlePayments(req: Request, env: Env, store: DurableObjectStub<PaymentStore>, origin: string) {
	const body = (await req.json().catch(() => null)) as Record<string, any> | null;
	if (!body) return adyenError(400, '702', 'Unable to parse JSON');
	if (!body.reference) return adyenError(422, '130', 'Required field \'reference\' is not provided.');
	if (!body.amount?.value || !body.amount?.currency) return adyenError(422, '100', 'Required field \'amount\' is not provided.');
	const currency = String(body.amount.currency).toUpperCase();
	if (!SUPPORTED_CURRENCIES.includes(currency)) return adyenError(422, '137', `Currency ${currency} is not supported (USD, EUR)`);
	body.amount.currency = currency;
	const pm = body.paymentMethod ?? {};
	const type: string = pm.type ?? '';
	const now = new Date().toISOString();
	const tx: Tx = {
		pspReference: pspRef(),
		merchantReference: String(body.reference),
		merchantAccount: String(body.merchantAccount ?? env.MERCHANT_ACCOUNT ?? 'PlaidyenDemoECOM'),
		amount: { value: Number(body.amount.value), currency: String(body.amount.currency) },
		method: type,
		shopperEmail: body.shopperEmail,
		resultCode: 'Received',
		returnUrl: body.returnUrl,
		createdAt: now,
		updatedAt: now,
	};

	if (type === 'scheme') {
		const num = String(pm.encryptedCardNumber ?? pm.number ?? '').replace(/^test_/, '').replace(/\D/g, '');
		if (num.length < 12) return adyenError(422, '101', 'Invalid card number');
		tx.brand = cardBrand(num);
		tx.last4 = num.slice(-4);
		if (num.endsWith('0002')) {
			tx.resultCode = 'Refused';
			await store.put(tx);
			await store.queueWebhook(tx.pspReference, false);
			return json({ pspReference: tx.pspReference, resultCode: 'Refused', refusalReason: 'Refused', refusalReasonCode: '2', merchantReference: tx.merchantReference });
		}
		if (num.endsWith('0006')) return redirect(tx, 'threeds', store, origin);
		tx.resultCode = 'Authorised';
		await store.put(tx);
		await store.queueWebhook(tx.pspReference, true);
		return json({
			pspReference: tx.pspReference,
			resultCode: 'Authorised',
			merchantReference: tx.merchantReference,
			amount: tx.amount,
			paymentMethod: { type: 'scheme', brand: tx.brand },
			additionalData: { cardSummary: tx.last4 },
		});
	}
	if (type === 'paypal' || type.startsWith('klarna')) {
		tx.brand = type;
		return redirect(tx, type === 'paypal' ? 'paypal' : 'klarna', store, origin);
	}
	return adyenError(422, '905', `Payment details are not supported (${type || 'missing type'})`);
}

async function redirect(tx: Tx, kind: string, store: DurableObjectStub<PaymentStore>, origin: string) {
	tx.resultCode = 'RedirectShopper';
	tx.redirectToken = token();
	await store.put(tx);
	return json({
		resultCode: 'RedirectShopper',
		pspReference: tx.pspReference,
		merchantReference: tx.merchantReference,
		action: {
			type: 'redirect',
			method: 'GET',
			paymentMethodType: tx.method,
			url: `${origin}/hpp/${kind}?t=${tx.redirectToken}`,
		},
	});
}

async function handleDetails(req: Request, store: DurableObjectStub<PaymentStore>) {
	const body = (await req.json().catch(() => null)) as Record<string, any> | null;
	const rr = body?.details?.redirectResult;
	if (!rr) return adyenError(422, '15_002', 'Missing details.redirectResult');
	const [tok, decision] = String(rr).split('.');
	const tx = await store.byToken(tok);
	if (!tx) return adyenError(422, '15_006', 'Invalid redirectResult');
	if (tx.resultCode === 'RedirectShopper') {
		tx.resultCode = decision === 'ok' ? 'Authorised' : decision === 'cancel' ? 'Cancelled' : 'Refused';
		tx.updatedAt = new Date().toISOString();
		await store.put(tx);
		if (tx.resultCode !== 'Cancelled') await store.queueWebhook(tx.pspReference, tx.resultCode === 'Authorised');
	}
	return json({
		pspReference: tx.pspReference,
		resultCode: tx.resultCode,
		merchantReference: tx.merchantReference,
		amount: tx.amount,
		paymentMethod: { type: tx.method, brand: tx.brand },
		...(tx.resultCode === 'Refused' ? { refusalReason: 'Refused' } : {}),
	});
}

const HPP: Record<string, { title: string; blurb: string; ok: string; no: string }> = {
	threeds: { title: 'Verify it’s you', blurb: 'Your bank asks you to confirm this card payment (3-D Secure 2 simulation).', ok: 'Approve payment', no: 'Decline' },
	paypal: { title: 'Pay with PayPal (simulated)', blurb: 'Signed in as demo-shopper@example.com. Review and approve the payment.', ok: 'Approve with PayPal', no: 'Cancel' },
	klarna: { title: 'Pay later with Klarna (simulated)', blurb: 'Pay in 4 interest-free instalments. Approve to continue.', ok: 'Confirm Pay in 4', no: 'Decline' },
};

async function hostedPage(kind: string, url: URL, store: DurableObjectStub<PaymentStore>) {
	const t = url.searchParams.get('t') ?? '';
	const tx = await store.byToken(t);
	const cfg = HPP[kind];
	if (!tx || !cfg) return page('Not found', '<div class="card"><h1>Link expired</h1><p class="muted">This payment session is no longer valid.</p></div>');
	const back = (d: string) => {
		const u = new URL(tx.returnUrl ?? 'about:blank');
		u.searchParams.set('redirectResult', `${t}.${d}`);
		return esc(u.toString());
	};
	const noDecision = kind === 'paypal' ? 'cancel' : 'no';
	const inst = kind === 'klarna' ? `<p class="muted">4 × ${fmt({ value: Math.ceil(tx.amount.value / 4), currency: tx.amount.currency })}</p>` : '';
	return page(
		cfg.title,
		`<div class="card" style="max-width:520px;margin:0 auto">
<p class="muted" style="margin:0">Merchant <b>${esc(tx.merchantAccount)}</b> · Order <code>${esc(tx.merchantReference)}</code></p>
<h1 style="margin-top:12px">${cfg.title}</h1><p class="muted">${cfg.blurb}</p>
<div class="amount">${fmt(tx.amount)}</div>${inst}
${kind === 'threeds' ? `<p class="muted">Card •••• ${esc(tx.last4)} (${esc(tx.brand)})</p>` : ''}
<div class="btns"><a class="btn ok" href="${back('ok')}">${cfg.ok}</a><a class="btn no" href="${back(noDecision)}">${cfg.no}</a></div>
</div>`
	);
}

async function dashboard(store: DurableObjectStub<PaymentStore>) {
	const txs = await store.list();
	const rows = txs
		.map(
			(t) => `<tr><td>${esc(t.createdAt.replace('T', ' ').slice(0, 19))}</td><td><code>${esc(t.pspReference)}</code></td>
<td>${esc(t.merchantReference)}</td><td>${esc(t.brand ?? t.method)}${t.last4 ? ` •••• ${esc(t.last4)}` : ''}</td>
<td>${fmt(t.amount)}</td><td><span class="pill ${esc(t.resultCode)}">${esc(t.resultCode)}</span></td>
<td>${t.webhook ? `${esc(t.webhook.status)} <span class="muted">${esc(t.webhook.at.slice(11, 19))}</span>` : '<span class="muted">pending</span>'}</td></tr>`
		)
		.join('');
	return page(
		'Transactions',
		`<div class="card"><h1>Transactions</h1><p class="muted">Simulated payments and AUTHORISATION webhooks. Refresh to update.</p>
<table><thead><tr><th>Created (UTC)</th><th>PSP ref</th><th>Order</th><th>Method</th><th>Amount</th><th>Result</th><th>Webhook</th></tr></thead>
<tbody>${rows || '<tr><td colspan="7" class="muted">No payments yet.</td></tr>'}</tbody></table></div>
<div class="card" style="margin-top:20px"><h2 style="margin-top:0;font-family:Georgia,serif">Test cards</h2>
<p><code>4111 1111 1111 1111</code> approved · <code>4000 0000 0000 0002</code> refused · <code>4212 3456 7891 0006</code> 3-D Secure challenge. Any future expiry, any CVC.</p></div>`
	);
}

export default {
	async fetch(req: Request, env: Env): Promise<Response> {
		const url = new URL(req.url);
		const store = env.STORE.get(env.STORE.idFromName('default'));
		const p = url.pathname;
		const svg = (s: string) => new Response(s, { headers: { 'content-type': 'image/svg+xml', 'cache-control': 'public, max-age=86400' } });

		if (p === '/logo.svg') return svg(LOGO_MARK);
		if (p === '/wordmark.svg') return svg(LOGO_WORDMARK);
		if (p === '/tile.svg') return svg(TARTAN_TILE);
		if (p === '/' || p === '/dashboard') return dashboard(store);
		const hpp = p.match(/^\/hpp\/(threeds|paypal|klarna)$/);
		if (hpp) return hostedPage(hpp[1], url, store);
		if (p === '/health') return json({ ok: true, service: 'plaid-yen' });
		if (p === '/debug/webhook-probe' && req.headers.get('x-api-key') === env.API_KEY && env.WEBHOOK_URL) {
			const tok = await fetch('https://account.demandware.com/dwsso/oauth2/access_token', {
				method: 'POST',
				headers: { authorization: `Basic ${btoa(`${env.AM_CLIENT_ID}:${env.AM_CLIENT_SECRET}`)}`, 'content-type': 'application/x-www-form-urlencoded' },
				body: new URLSearchParams({ grant_type: 'client_credentials', scope: `SALESFORCE_COMMERCE_API:${env.AM_TENANT} c_notify_rw` }),
			});
			const tj = (await tok.json()) as { access_token?: string; scope?: string };
			const r = await fetch(env.NOTIFY_URL ?? '', {
				method: 'POST',
				headers: { authorization: `Bearer ${tj.access_token}`, 'content-type': 'application/json' },
				body: '{"notificationData":{}}',
			});
			return json({ tokenStatus: tok.status, scope: tj.scope, status: r.status, server: r.headers.get('server'), cfRay: r.headers.get('cf-ray'), body: (await r.text()).slice(0, 600) });
		}

		const api = p.match(/^\/v\d+\/(paymentMethods|payments|payments\/details)$/);
		if (api && req.method === 'POST') {
			if (!env.API_KEY || req.headers.get('x-api-key') !== env.API_KEY) {
				return adyenError(401, '000', 'HTTP Status Response - Unauthorized');
			}
			if (api[1] === 'paymentMethods') return json(PAYMENT_METHODS);
			if (api[1] === 'payments') return handlePayments(req, env, store, url.origin);
			return handleDetails(req, store);
		}
		return json({ status: 404, message: 'Not found' }, 404);
	},
};
