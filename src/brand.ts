// Plaid-yen — a fictional, test-only payment service provider. Original tartan branding.

export const TARTAN_RED = '#b3202a';
export const TARTAN_GREEN = '#1f4d3a';
export const TARTAN_NAVY = '#14213d';
export const TARTAN_GOLD = '#e0b040';

/** Square tartan tile used as the app icon and the page background accent. */
export const TARTAN_TILE = `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64">
<rect width="64" height="64" fill="${TARTAN_RED}"/>
<g fill="${TARTAN_GREEN}" opacity=".85"><rect x="8" width="16" height="64"/><rect y="8" width="64" height="16"/></g>
<g fill="${TARTAN_NAVY}" opacity=".7"><rect x="40" width="10" height="64"/><rect y="40" width="64" height="10"/></g>
<g fill="${TARTAN_GOLD}"><rect x="31" width="2" height="64"/><rect y="31" width="64" height="2"/></g>
<g fill="#fff" opacity=".35"><rect x="15" width="2" height="64"/><rect y="15" width="64" height="2"/></g>
</svg>`;

/** Logo mark: a googly-eyed credit card in a tartan bow tie, on a tartan tile. */
export const LOGO_MARK = `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256">
<defs>
<pattern id="t" width="64" height="64" patternUnits="userSpaceOnUse">${TARTAN_TILE.replace(/<\/?svg[^>]*>/g, '')}</pattern>
<pattern id="s" width="32" height="32" patternUnits="userSpaceOnUse"><g transform="scale(.5)">${TARTAN_TILE.replace(/<\/?svg[^>]*>/g, '')}</g></pattern>
<clipPath id="r"><rect width="256" height="256" rx="56"/></clipPath>
</defs>
<g clip-path="url(#r)"><rect width="256" height="256" fill="url(#t)"/></g>
<g transform="rotate(-8 128 120)">
<rect x="40" y="62" width="176" height="112" rx="16" fill="#fff" stroke="${TARTAN_NAVY}" stroke-width="6"/>
<rect x="40" y="82" width="176" height="18" fill="${TARTAN_NAVY}"/>
<rect x="58" y="114" width="30" height="22" rx="4" fill="${TARTAN_GOLD}" stroke="${TARTAN_NAVY}" stroke-width="3"/>
<circle cx="128" cy="128" r="17" fill="#fff" stroke="${TARTAN_NAVY}" stroke-width="5"/><circle cx="133" cy="133" r="8" fill="${TARTAN_NAVY}"/>
<circle cx="172" cy="128" r="17" fill="#fff" stroke="${TARTAN_NAVY}" stroke-width="5"/><circle cx="165" cy="121" r="8" fill="${TARTAN_NAVY}"/>
<path d="M126 154q24 16 48 0" fill="none" stroke="${TARTAN_NAVY}" stroke-width="6" stroke-linecap="round"/>
</g>
<g stroke="${TARTAN_NAVY}" stroke-width="5" stroke-linejoin="round">
<path d="M128 204l-44-24v48z" fill="${TARTAN_GOLD}"/><path d="M128 204l44-24v48z" fill="${TARTAN_GOLD}"/>
<rect x="116" y="192" width="24" height="24" rx="6" fill="${TARTAN_RED}"/>
</g>
</svg>`;

export const LOGO_WORDMARK = `<svg xmlns="http://www.w3.org/2000/svg" width="220" height="48" viewBox="0 0 220 48">
<g transform="scale(.1875)">${LOGO_MARK.replace(/<\/?svg[^>]*>/g, '')}</g>
<text x="58" y="33" font-family="Georgia, 'Times New Roman', serif" font-size="27" font-weight="700" fill="${TARTAN_NAVY}">Plaid-yen</text>
</svg>`;

export function page(title: string, body: string): Response {
	const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} · Plaid-yen</title><link rel="icon" href="/logo.svg">
<style>
:root{--red:${TARTAN_RED};--green:${TARTAN_GREEN};--navy:${TARTAN_NAVY};--gold:${TARTAN_GOLD}}
*{box-sizing:border-box}body{margin:0;font:15px/1.5 system-ui,-apple-system,Segoe UI,sans-serif;color:var(--navy);background:#f6f3ee}
.band{height:10px;background:url('/tile.svg') repeat-x;background-size:10px 10px}
header{display:flex;align-items:center;justify-content:space-between;padding:18px 28px;background:#fff;border-bottom:1px solid #e6e0d6}
.test{font:600 11px system-ui;letter-spacing:.08em;text-transform:uppercase;background:var(--gold);color:var(--navy);padding:4px 10px;border-radius:999px}
main{max-width:980px;margin:32px auto;padding:0 20px}
.card{background:#fff;border:1px solid #e6e0d6;border-radius:16px;padding:28px;box-shadow:0 8px 24px -16px rgba(20,33,61,.35)}
h1{font-family:Georgia,serif;margin:0 0 6px}.muted{color:#6b6559}
.amount{font:700 34px Georgia,serif;margin:14px 0}
.btns{display:flex;gap:12px;margin-top:22px;flex-wrap:wrap}
button,.btn{appearance:none;border:0;border-radius:10px;padding:12px 22px;font:600 15px system-ui;cursor:pointer;text-decoration:none;display:inline-block}
.ok{background:var(--green);color:#fff}.no{background:#fff;color:var(--red);border:2px solid var(--red)}
table{width:100%;border-collapse:collapse;font-size:14px}th,td{text-align:left;padding:10px 8px;border-bottom:1px solid #eee7dc}
th{font-size:12px;text-transform:uppercase;letter-spacing:.06em;color:#6b6559}
.pill{padding:2px 9px;border-radius:999px;font-size:12px;font-weight:600}
.Authorised{background:#e3f1ea;color:var(--green)}.Refused,.Cancelled{background:#f8e3e4;color:var(--red)}.RedirectShopper{background:#fbf1d8;color:#7a5a00}
code{background:#f1ece3;padding:1px 6px;border-radius:6px}
footer{text-align:center;color:#9a9284;font-size:12px;margin:40px 0}
</style></head><body><div class="band"></div>
<header><img src="/wordmark.svg" alt="Plaid-yen" height="40"><span class="test">Test mode · no real money</span></header>
<main>${body}</main>
<footer>Plaid-yen is a fictional payment simulator for demos. Not affiliated with any real payment provider.</footer>
<div class="band"></div></body></html>`;
	return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
}

export const esc = (s: unknown) =>
	String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
