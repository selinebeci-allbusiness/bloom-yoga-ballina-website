// Weekly theme emails for Bloom Yoga Ballina and Yoga with Selin (Coorabell Hall).
//
// One theme a week from public.theme_list, in order, the same for both businesses. Every week has a draft per
// business (public.theme_emails) that Selin reviews in the agents app (Weekly Email tab). On Sunday at 12pm Sydney
// time each draft that is still a draft is sent to that business's MailerLite subscribers; "Send now" sends early.
// As soon as a week is sent, the next week's drafts are made and Selin gets an email that they're ready.
// On Saturday at 9am she gets a reminder that they go out tomorrow.
//
//   GET  ?tick=1                -> run the schedule (pg_cron every 5 minutes; safe to call any time)
//   GET  ?preview=<token>       -> the email as subscribers see it (token from theme_emails.preview_token)
//   POST ?u=<token>             -> unsubscribe (one-click from the email's List-Unsubscribe header, and the
//                                  Unsubscribe pages on bloomyogaballina.com.au/unsubscribe and selinebeci.com/yoga/unsubscribe)
//   GET  ?status=1              -> which MailerLite accounts are connected, and how many subscribers
//   POST ?add=1                 -> add new students to MailerLite: Bloom (agents app, "Bloom Students") or Yoga with Selin
//                                  (yoga-mailerlite-sync, "Yoga with Selin Students")
//
// Each business only sends once Selin says it's live: theme_private send_bloom / send_yoga = "on". Until then its
// drafts can be reviewed but nothing goes to subscribers (on its Sunday it's marked "not sent"), and no reminders.
//
// Secrets: BLOOM_RESEND_API_KEY (Bloom sending), MAILERLITE_BLOOM_API_KEY, MAILERLITE_YOGA_API_KEY.
// Yoga with Selin emails go out from yoga@selinebeci.com through yoga-theme-relay in the selin-ebeci project.
import { createClient } from "npm:@supabase/supabase-js@2";
import { SIGNATURES } from "./signatures.ts";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const SELF = Deno.env.get("SUPABASE_URL")! + "/functions/v1/theme-emails";
const RELAY = "https://tcglzmwtmkylvhrxxosg.supabase.co/functions/v1/yoga-theme-relay";
const TZ = "Australia/Sydney";
const NOTIFY_TO = "selin@bloomyogaballina.com.au";
const AGENTS = "https://agentsapp.bloomyogaballina.com.au/weekly-email";
const LATE_LIMIT_H = 48; // a draft more than 2 days past its Sunday is skipped, not sent late

type Brand = "bloom" | "yoga";
const BRANDS: Brand[] = ["bloom", "yoga"];
const B = {
  bloom: {
    name: "Bloom Yoga Ballina", from: "Bloom Yoga Ballina <selin@bloomyogaballina.com.au>", reply: "selin@bloomyogaballina.com.au",
    mlKey: "MAILERLITE_BLOOM_API_KEY", site: "https://www.bloomyogaballina.com.au",
    book: "https://www.bloomyogaballina.com.au/timetable/", free: "https://www.bloomyogaballina.com.au/free-class",
    img: "https://www.bloomyogaballina.com.au/images/email/",
    classes: "Join us at the studio, 2/11 Westland Place, West Ballina. See the timetable for this week's classes.",
    bg: "#F4EDE2", card: "#FFFBF5", accent: "#A8502F", ink: "#504D42", muted: "#7A766A", line: "#E8DCCB", btnText: "#FFFFFF",
    head: `<img src="https://www.bloomyogaballina.com.au/images/email/bloom-logo-email.png" width="84" height="48" alt="Bloom Yoga Ballina" style="display:block;border:0;width:84px;height:48px">`,
    address: "Bloom Yoga Ballina, 2/11 Westland Place, West Ballina NSW 2478, Australia",
  },
  yoga: {
    name: "Yoga with Selin", from: "Yoga with Selin <yoga@selinebeci.com>", reply: "yoga@selinebeci.com",
    mlKey: "MAILERLITE_YOGA_API_KEY", site: "https://www.selinebeci.com/yoga/",
    book: "https://www.selinebeci.com/yoga/#classes", free: "https://www.selinebeci.com/yoga/?offer=free#classes",
    img: "https://www.selinebeci.com/assets/email/yoga/",
    classes: "Classes are on Tuesdays at 5:30pm, Thursdays at 7:30am and Saturdays at 10am at Coorabell Hall.",
    bg: "#E3E9EC", card: "#F3F5F6", accent: "#504D42", ink: "#4D4953", muted: "#7B7781", line: "#D7DEE4", btnText: "#FFFFFF",
    head: `<div style="font-family:Georgia,'Times New Roman',serif;font-size:24px;color:#504D42">Selin Ebeci</div><div style="font-size:11px;letter-spacing:.14em;text-transform:uppercase;font-weight:700;color:#7B7781;padding-top:2px">Yoga with Selin · Coorabell Hall</div>`,
    address: "Yoga with Selin, Coorabell Hall, 565 Coolamon Scenic Drive, Coorabell NSW 2479, Australia",
  },
} as const;
const PHOTOS = [
  { f: "hall-savasana-adjust.jpg", alt: "Selin kneeling beside a student, gently holding her hand during relaxation" },
  { f: "hall-childs-pose-front.jpg", alt: "Selin at the front of the hall as the class rests in child's pose" },
  { f: "class-triangle.jpg", alt: "A yoga class in the hall reaching up in triangle pose beside cork blocks" },
  { f: "hall-childs-pose-wide.jpg", alt: "The whole class in child's pose with morning sun across the hall floor" },
  { f: "hall-adjust-close.jpg", alt: "Selin guiding a student's arm as the class lies in relaxation" },
  { f: "class-seated-twist.jpg", alt: "Students sitting on blocks in a gentle seated twist" },
  { f: "hall-savasana.jpg", alt: "The class lying in relaxation in a circle around the hall" },
  { f: "class-childs-pose.jpg", alt: "Students resting in child's pose on their mats" },
  { f: "class-rolling-mats.jpg", alt: "Smiles as students roll up their mats after class" },
];

const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { "Content-Type": "application/json" } });
const html = (s: string, status = 200) => new Response(s, { status, headers: { "Content-Type": "text/html; charset=utf-8" } });
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

// ---------- Sydney time ----------
function offsetMin(d: Date) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: TZ, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })
    .formatToParts(d).map((x) => [x.type, x.value]));
  return (Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - d.getTime()) / 60000;
}
function zoned(date: string, time: string) {
  const [y, m, d] = date.split("-").map(Number), [hh, mm] = time.split(":").map(Number);
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  let t = new Date(guess - offsetMin(new Date(guess)) * 60000);
  t = new Date(guess - offsetMin(t) * 60000);
  return t;
}
const localDate = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(d);
const addDays = (date: string, n: number) => new Date(Date.parse(date + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);
const dayLabel = (d: Date) => new Intl.DateTimeFormat("en-AU", { timeZone: TZ, weekday: "long", day: "numeric", month: "long" }).format(d);

// ---------- private settings ----------
async function priv(key: string) {
  const { data } = await db.from("theme_private").select("value").eq("key", key).maybeSingle();
  return (data?.value as string) || "";
}

const live = async (brand: Brand) => (await priv("send_" + brand)) === "on";

// ---------- unsubscribe tokens ----------
const b64u = (s: string) => btoa(unescape(encodeURIComponent(s))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64u = (s: string) => decodeURIComponent(escape(atob(s.replace(/-/g, "+").replace(/_/g, "/"))));
async function sign(text: string) {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(await priv("unsubscribe_secret")), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(text)));
  return [...sig.slice(0, 16)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
// The link in the email opens the business's own Unsubscribe page (Supabase can't show web pages);
// the List-Unsubscribe header points straight here for one-click unsubscribing.
const UNSUB_PAGE = { bloom: "https://www.bloomyogaballina.com.au/unsubscribe/", yoga: "https://www.selinebeci.com/yoga/unsubscribe" };
async function unsubToken(brand: Brand, email: string) {
  const p = b64u(brand + "|" + email.toLowerCase());
  return `${p}.${await sign(p)}`;
}

// ---------- the email ----------
function paragraphs(text: string, style: string) {
  return String(text || "").trim().split(/\n\s*\n/).filter(Boolean)
    .map((p) => `<p style="${style}">${esc(p).replace(/\n/g, "<br>")}</p>`).join("");
}
function render(brand: Brand, e: { subject: string; intro: string; announcement: string }, theme: { name: string; position: number }, who: { first: string; unsub: string }) {
  const c = B[brand];
  const p1 = PHOTOS[(theme.position - 1) % PHOTOS.length], p2 = PHOTOS[theme.position % PHOTOS.length];
  const pStyle = `margin:0 0 14px;font-size:16px;line-height:1.65;color:${c.ink}`;
  const btn = (href: string, label: string) => `<a href="${href}" style="display:inline-block;background:${c.accent};color:${c.btnText};text-decoration:none;border-radius:12px 0;padding:12px 22px;font-size:15px;font-weight:700">${label}</a>`;
  const photo = (p: typeof p1) => `<img src="${c.img}${p.f}" width="512" alt="${esc(p.alt)}" style="display:block;width:100%;max-width:512px;height:auto;border:0;border-radius:14px 0;margin:6px 0 20px">`;
  const ann = e.announcement.trim()
    ? `<div style="background:${c.bg};border-radius:14px 0;padding:16px 18px;margin:6px 0 20px"><div style="font-size:12px;letter-spacing:.12em;text-transform:uppercase;font-weight:700;color:${c.accent};margin-bottom:6px">Announcements</div>${paragraphs(e.announcement, `margin:0 0 8px;font-size:15px;line-height:1.6;color:${c.ink}`)}</div>`
    : "";
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(e.subject)}</title></head>
<body style="margin:0;padding:0;background:${c.bg};font-family:Helvetica,Arial,sans-serif;color:${c.ink}">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${c.bg};padding:24px 10px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:${c.card};border-radius:18px 0"><tr><td style="padding:26px 24px">
${c.head}
<div style="font-size:12px;letter-spacing:.14em;text-transform:uppercase;font-weight:700;color:${c.muted};margin:24px 0 4px">This week's theme</div>
<h1 style="margin:0 0 16px;font-family:Georgia,'Times New Roman',serif;font-weight:400;font-size:28px;line-height:1.2;color:${c.accent}">${esc(theme.name)}</h1>
<p style="${pStyle}">Hi ${esc(who.first || "there")},</p>
${paragraphs(e.intro, pStyle)}
${ann}
${photo(p1)}
<p style="${pStyle}">${esc(c.classes)}</p>
<p style="margin:0 0 22px">${btn(c.book, "Book your class")}</p>
<p style="${pStyle}"><b>Never been to a class?</b> Your first class is free, and every level is welcome.</p>
<p style="margin:0 0 22px">${btn(c.free, "Book a First Class Free")}</p>
${photo(p2)}
<p style="${pStyle}">See you on the mat,</p>
${SIGNATURES[brand]}
</td></tr></table>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px"><tr><td style="padding:16px 24px;font-size:12px;line-height:1.6;color:${c.muted};text-align:center">
You're receiving this because you joined the ${esc(c.name)} mailing list.<br>${esc(c.address)}<br>
<a href="${who.unsub}" style="color:${c.muted}">Unsubscribe</a></td></tr></table>
</td></tr></table></body></html>`;
}

// ---------- MailerLite ----------
async function subscribers(brand: Brand) {
  const key = Deno.env.get(B[brand].mlKey);
  if (!key) return null;
  const out: { email: string; first: string }[] = [];
  let cursor = "";
  for (let i = 0; i < 50; i++) {
    const r = await fetch(`https://connect.mailerlite.com/api/subscribers?filter[status]=active&limit=1000${cursor ? "&cursor=" + cursor : ""}`, {
      headers: { Authorization: "Bearer " + key, Accept: "application/json" },
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error("MailerLite " + r.status + ": " + (j?.message || ""));
    for (const s of j.data || []) if (s.email) out.push({ email: String(s.email).toLowerCase(), first: String(s.fields?.name || "").trim().split(/\s+/)[0] || "" });
    cursor = j.meta?.next_cursor || "";
    if (!cursor) break;
  }
  const { data: un } = await db.from("theme_unsubscribes").select("address").eq("brand", brand);
  const gone = new Set((un || []).map((u: any) => u.address));
  return out.filter((s) => !gone.has(s.email));
}
async function mailerliteUnsubscribe(brand: Brand, email: string) {
  const key = Deno.env.get(B[brand].mlKey);
  if (!key) return;
  await fetch("https://connect.mailerlite.com/api/subscribers", {
    method: "POST", headers: { Authorization: "Bearer " + key, "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ email, status: "unsubscribed" }),
  }).catch(() => {});
}

// ---------- sending ----------
async function resendBatch(items: { to: string; subject: string; html: string; unsubscribe_url: string }[], brand: Brand) {
  if (brand === "yoga") {
    const r = await fetch(RELAY, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ secret: await priv("yoga_relay_secret"), emails: items }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error("yoga relay: " + (j?.error || r.status));
    return;
  }
  const key = Deno.env.get("BLOOM_RESEND_API_KEY");
  if (!key) throw new Error("BLOOM_RESEND_API_KEY not set");
  const r = await fetch("https://api.resend.com/emails/batch", {
    method: "POST", headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" },
    body: JSON.stringify(items.map((i) => ({ from: B[brand].from, to: [i.to], reply_to: B[brand].reply, subject: i.subject, html: i.html,
      headers: { "List-Unsubscribe": `<${i.unsubscribe_url}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } }))),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error("Resend: " + (j?.message || r.status));
}
async function notify(subject: string, body: string) {
  const key = Deno.env.get("BLOOM_RESEND_API_KEY");
  if (!key) return;
  await fetch("https://api.resend.com/emails", {
    method: "POST", headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" },
    body: JSON.stringify({ from: "Bloom agents <selin@bloomyogaballina.com.au>", to: [NOTIFY_TO], subject,
      html: `<div style="font-family:Helvetica,Arial,sans-serif;font-size:15px;line-height:1.6;color:#504D42">${body}<p><a href="${AGENTS}" style="color:#A8502F;font-weight:700">Open the Weekly Email tab</a></p></div>` }),
  }).catch(() => {});
}

async function sendOne(e: any, week: any, theme: any) {
  const brand = e.brand as Brand;
  const list = await subscribers(brand);
  if (list === null) {
    await db.from("theme_emails").update({ status: "skipped", note: `${B[brand].name} MailerLite isn't connected yet, so nothing was sent.` }).eq("id", e.id);
    return { brand, skipped: true };
  }
  let sent = 0;
  for (let i = 0; i < list.length; i += 100) {
    const chunk = list.slice(i, i + 100);
    // Only people not already sent this email (a retry never doubles up).
    const { data: fresh, error } = await db.from("theme_email_sends").upsert(chunk.map((s) => ({ email_id: e.id, address: s.email })), { onConflict: "email_id,address", ignoreDuplicates: true }).select("address");
    if (error) throw new Error(error.message);
    const todo = chunk.filter((s) => (fresh || []).some((f: any) => f.address === s.email));
    if (!todo.length) continue;
    const items = [];
    for (const s of todo) {
      const t = await unsubToken(brand, s.email);
      items.push({ to: s.email, subject: e.subject, unsubscribe_url: `${SELF}?u=${t}`,
        html: render(brand, e, { name: theme.name, position: week.position }, { first: s.first, unsub: `${UNSUB_PAGE[brand]}?u=${t}` }) });
    }
    try { await resendBatch(items, brand); }
    catch (err) {
      await db.from("theme_email_sends").delete().eq("email_id", e.id).in("address", todo.map((s) => s.email));
      throw err;
    }
    sent += todo.length;
  }
  const { count } = await db.from("theme_email_sends").select("address", { count: "exact", head: true }).eq("email_id", e.id);
  await db.from("theme_emails").update({ status: "sent", sent_at: new Date().toISOString(), sent_count: count ?? sent, note: null }).eq("id", e.id);
  return { brand, sent };
}

// ---------- the weekly schedule ----------
async function makeWeek(sendAt: Date, position: number) {
  const { data: t } = await db.from("theme_list").select("*").eq("position", position).single();
  const { data: w, error } = await db.from("theme_weeks").upsert({ send_at: sendAt.toISOString(), position }, { onConflict: "send_at", ignoreDuplicates: true }).select("*");
  let week = w?.[0];
  if (!week) week = (await db.from("theme_weeks").select("*").eq("send_at", sendAt.toISOString()).single()).data;
  if (error && !week) throw new Error(error.message);
  await db.from("theme_emails").upsert(BRANDS.map((brand) => ({ week_id: week.id, brand, subject: `This week's theme: ${t.name}`, intro: t.blurb })), { onConflict: "week_id,brand", ignoreDuplicates: true });
  return { week, theme: t };
}

async function tick() {
  const now = Date.now();
  const log: unknown[] = [];
  const { count: themes } = await db.from("theme_list").select("position", { count: "exact", head: true });
  const total = themes || 22;

  // 1. Always have a week to work on.
  let { data: latest } = await db.from("theme_weeks").select("*").order("send_at", { ascending: false }).limit(1).maybeSingle();
  if (!latest) {
    const first = new Date(await priv("first_send_at") || new Date(now + 7 * 864e5).toISOString());
    latest = (await makeWeek(first, 1)).week;
    log.push({ created: latest.send_at });
  }

  // 2. Send what's due: Sunday 12pm drafts, and anything Selin pressed "Send now" on.
  const { data: weeks } = await db.from("theme_weeks").select("*, theme_list(name), theme_emails(*)").gte("send_at", new Date(now - 21 * 864e5).toISOString()).order("send_at");
  for (const w of weeks || []) {
    for (const e of (w as any).theme_emails || []) {
      const due = (e.status === "draft" && Date.parse(w.send_at) <= now) || e.status === "send_now";
      if (!due) continue;
      if (!(await live(e.brand))) {
        // Not live yet: nothing goes to subscribers. Its Sunday passes as "not sent", so the weekly themes keep moving.
        if (e.status === "draft") await db.from("theme_emails").update({ status: "skipped", note: `Not sent: ${B[e.brand as Brand].name} isn't live yet.` }).eq("id", e.id).eq("status", "draft");
        else await db.from("theme_emails").update({ status: "draft", note: `Not sent: ${B[e.brand as Brand].name} isn't live yet.` }).eq("id", e.id).eq("status", "send_now");
        continue;
      }
      if (e.status === "draft" && now - Date.parse(w.send_at) > LATE_LIMIT_H * 3600e3) {
        await db.from("theme_emails").update({ status: "skipped", note: "Not sent: more than 2 days past its Sunday." }).eq("id", e.id).eq("status", "draft");
        continue;
      }
      const { data: claimed } = await db.from("theme_emails").update({ status: "sending", claimed_at: new Date().toISOString() }).eq("id", e.id).eq("status", e.status).select("*");
      if (!claimed?.length) continue;
      try { log.push(await sendOne(claimed[0], w, (w as any).theme_list)); }
      catch (err) {
        const msg = (err as Error).message;
        // Back to a draft so the next run tries again; after the late limit it is skipped.
        await db.from("theme_emails").update({ status: e.status === "send_now" ? "send_now" : "draft", note: "Sending failed, trying again: " + msg }).eq("id", e.id);
        await notify(`Weekly email: ${B[e.brand as Brand].name} didn't send yet`, `<p>The ${esc((w as any).theme_list?.name)} email for ${esc(B[e.brand as Brand].name)} hit a problem and will be tried again in a few minutes.</p><p style="color:#7A766A">${esc(msg)}</p>`);
        log.push({ brand: e.brand, error: msg });
      }
    }
  }
  // A "sending" row older than 20 minutes means a run was cut off mid-way: give it back to the next run
  // (people it already reached are recorded, so they won't get it twice).
  await db.from("theme_emails").update({ status: "send_now", note: "Picked up again after an interrupted send." }).eq("status", "sending").lt("claimed_at", new Date(now - 20 * 60e3).toISOString());

  // 3. As soon as the latest week is finished (sent or skipped), make next week's drafts.
  latest = (await db.from("theme_weeks").select("*, theme_emails(status)").order("send_at", { ascending: false }).limit(1).single()).data;
  const done = ((latest as any).theme_emails || []).every((x: any) => ["sent", "skipped", "failed"].includes(x.status));
  if (done) {
    let next = zoned(addDays(localDate(new Date(latest.send_at)), 7), "12:00");
    while (next.getTime() <= now) next = zoned(addDays(localDate(next), 7), "12:00"); // never schedule in the past
    const made = await makeWeek(next, (latest.position % total) + 1);
    latest = made.week;
    log.push({ created: latest.send_at, theme: made.theme.name });
  }

  // 4. Tell Selin the drafts are ready (once), and remind her on Saturday morning.
  const { data: cur } = await db.from("theme_weeks").select("*, theme_list(name), theme_emails(status)").order("send_at", { ascending: false }).limit(1).single();
  const anyLive = (await live("bloom")) || (await live("yoga"));
  if (cur && anyLive) {
    const name = (cur as any).theme_list?.name, when = dayLabel(new Date(cur.send_at));
    if (!cur.ready_notified_at) {
      await db.from("theme_weeks").update({ ready_notified_at: new Date().toISOString() }).eq("id", cur.id).is("ready_notified_at", null);
      await notify(`Next week's theme emails are ready: ${name}`, `<p>The ${esc(name)} emails for Bloom Yoga Ballina and Yoga with Selin are drafted.</p><p>Add any announcements before <b>${esc(when)} at 12pm</b>. If you leave them as they are, they'll go out automatically then.</p>`);
    }
    const saturday9 = zoned(addDays(localDate(new Date(cur.send_at)), -1), "09:00").getTime();
    const pending = ((cur as any).theme_emails || []).some((x: any) => x.status === "draft");
    if (!cur.reminded_at && pending && now >= saturday9 && now < Date.parse(cur.send_at)) {
      await db.from("theme_weeks").update({ reminded_at: new Date().toISOString() }).eq("id", cur.id).is("reminded_at", null);
      await notify(`Reminder: the ${name} emails go out tomorrow at 12pm`, `<p>Tomorrow at 12pm the ${esc(name)} emails go out to Bloom Yoga Ballina and Yoga with Selin subscribers.</p><p>Any announcements to add?</p>`);
    }
  }
  return log;
}

// ---------- new students from the agents app ----------
// POST ?add=1 {brand, secret, group, contacts:[{email, name}]} -> adds each person to that brand's MailerLite account and the group.
// Never resubscribes anyone: unsubscribed, bounced, junk or unconfirmed people are skipped and left as they are.
async function mlFetch(key: string, path: string, init?: RequestInit) {
  return await fetch("https://connect.mailerlite.com/api" + path, { ...init, headers: { Authorization: "Bearer " + key, "Content-Type": "application/json", Accept: "application/json" } });
}
async function groupId(key: string, name: string) {
  const r = await mlFetch(key, `/groups?filter[name]=${encodeURIComponent(name)}&limit=100`);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error("MailerLite groups " + r.status);
  const g = (j.data || []).find((x: any) => String(x.name).toLowerCase() === name.toLowerCase());
  if (g) return String(g.id);
  const c = await mlFetch(key, "/groups", { method: "POST", body: JSON.stringify({ name }) });
  const cj = await c.json().catch(() => ({}));
  if (!c.ok) throw new Error("MailerLite create group " + c.status);
  return String(cj.data.id);
}
async function addContacts(body: any) {
  // Bloom students come from the agents app; Yoga with Selin students from yoga-mailerlite-sync (selin-ebeci project).
  const brand: Brand = body?.brand === "yoga" ? "yoga" : "bloom";
  const secret = await priv(brand === "yoga" ? "yoga_relay_secret" : "agents_secret");
  if (!body?.secret || !secret || body.secret !== secret) return json({ error: "forbidden" }, 403);
  const key = Deno.env.get(B[brand].mlKey);
  if (!key) return json({ error: "not_connected" }, 409);
  const gid = await groupId(key, String(body.group || (brand === "yoga" ? "Yoga with Selin Students" : "Bloom Students")));
  const results: { email: string; result: string }[] = [];
  for (const c of (body.contacts || []).slice(0, 100)) {
    const email = String(c.email || "").trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { results.push({ email, result: "skipped" }); continue; }
    try {
      const g = await mlFetch(key, "/subscribers/" + encodeURIComponent(email));
      if (g.status === 404) {
        const parts = String(c.name || "").trim().split(/\s+/).filter(Boolean);
        const r = await mlFetch(key, "/subscribers", { method: "POST", body: JSON.stringify({ email, fields: { name: parts[0] || "", last_name: parts.slice(1).join(" ") }, groups: [gid] }) });
        results.push({ email, result: r.ok ? "added" : "failed" });
        continue;
      }
      if (!g.ok) { results.push({ email, result: "failed" }); continue; }
      const sub = (await g.json()).data;
      if (sub.status !== "active") { results.push({ email, result: "skipped" }); continue; }
      if ((sub.groups || []).some((x: any) => String(x.id) === gid)) { results.push({ email, result: "already" }); continue; }
      const r = await mlFetch(key, `/subscribers/${sub.id}/groups/${gid}`, { method: "POST" });
      results.push({ email, result: r.ok ? "tagged" : "failed" });
    } catch { results.push({ email, result: "failed" }); }
  }
  return json({ ok: true, results });
}

// ---------- unsubscribe ----------
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
async function unsubscribe(token: string) {
  const out = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...CORS, "Content-Type": "application/json" } });
  const [p, s] = token.split(".");
  if (!p || !s || (await sign(p)) !== s) return out({ ok: false, error: "invalid" }, 400);
  const [brand, email] = unb64u(p).split("|") as [Brand, string];
  if (!B[brand] || !email) return out({ ok: false, error: "invalid" }, 400);
  await db.from("theme_unsubscribes").upsert({ brand, address: email }, { onConflict: "brand,address", ignoreDuplicates: true });
  await mailerliteUnsubscribe(brand, email);
  return out({ ok: true, brand: B[brand].name });
}

Deno.serve(async (req) => {
  try {
    const url = new URL(req.url);
    if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
    if (url.searchParams.has("add") && req.method === "POST") return await addContacts(await req.json().catch(() => ({})));
    const u = url.searchParams.get("u");
    if (u) return req.method === "POST" ? await unsubscribe(u) : json({ error: "Use the Unsubscribe link in the email." }, 400);
    const pv = url.searchParams.get("preview");
    if (pv) {
      if (!/^[0-9a-f-]{36}$/i.test(pv)) return html("Not found", 404);
      const { data: e } = await db.from("theme_emails").select("*, theme_weeks(position, theme_list(name))").eq("preview_token", pv).maybeSingle();
      if (!e) return html("Not found", 404);
      const w: any = (e as any).theme_weeks;
      return html(render(e.brand, e, { name: w.theme_list.name, position: w.position }, { first: "Selin", unsub: "#" }));
    }
    if (url.searchParams.has("status")) {
      const out: Record<string, unknown> = {};
      for (const b of BRANDS) {
        out[b + "_live"] = await live(b);
        try { const l = await subscribers(b); out[b] = l === null ? { connected: false } : { connected: true, subscribers: l.length }; }
        catch (err) { out[b] = { connected: true, error: (err as Error).message }; }
      }
      return json(out);
    }
    if (url.searchParams.has("tick")) return json({ ok: true, log: await tick() });
    return json({ error: "Unknown request" }, 400);
  } catch (err) {
    console.error(err);
    return json({ error: (err as Error).message }, 500);
  }
});
