// Sends Bloom's queued emails (public.email_outbox): a receipt after every payment, a confirmation after every booking,
// and a cancellation email when the studio cancels a class.
// Triggered by the database whenever an email is queued; it only ever sends what is already queued.
// Needs the BLOOM_RESEND_API_KEY secret. Until it is set, queued emails are marked skipped (nothing is sent later by surprise).
// Every email ends with Selin's Bloom signature (signature.ts, the same one used in Gmail).
// The 3 for $45 offer and the "keep your practice going" email also go as a text, through Selin's ClickSend account
// via yoga-theme-relay in the selin-ebeci project (shared secret: theme_private yoga_relay_secret).
import { createClient } from "npm:@supabase/supabase-js@2";
import { SIGNATURE } from "./signature.ts";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const FROM = Deno.env.get("EMAIL_FROM") || "Bloom Yoga Ballina <selin@bloomyogaballina.com.au>";
const REPLY_TO = Deno.env.get("EMAIL_REPLY_TO") || "selin@bloomyogaballina.com.au";
const SITE = "https://www.bloomyogaballina.com.au";
const TZ = "Australia/Sydney";
const RELAY = "https://tcglzmwtmkylvhrxxosg.supabase.co/functions/v1/yoga-theme-relay";

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const money = (c: number, cur = "AUD") => (cur.toUpperCase() === "AUD" ? "$" : cur.toUpperCase() + " ") + (c / 100).toFixed(2).replace(/\.00$/, "");
const dayLong = (d: string) => new Intl.DateTimeFormat("en-AU", { timeZone: TZ, weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(new Date(d));
const time = (d: string) => new Intl.DateTimeFormat("en-AU", { timeZone: TZ, hour: "numeric", minute: "2-digit" }).format(new Date(d)).replace(" ", "").toLowerCase();

// brand: false leaves out the "bloom" word at the top (the "keep your practice going" email).
function layout(title: string, body: string, brand = true) {
  return `<!doctype html><html><body style="margin:0;background:#F4EDE2;font-family:Helvetica,Arial,sans-serif;color:#504D42">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F4EDE2;padding:28px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#FFFBF5;border-radius:8px;padding:28px">
${brand ? `<tr><td style="font-family:Georgia,'Times New Roman',serif;color:#A8502F;font-size:26px;padding-bottom:4px">bloom</td></tr>` : ""}
<tr><td style="font-family:Georgia,'Times New Roman',serif;color:#A8502F;font-size:22px;padding:14px 0 10px">${esc(title)}</td></tr>
<tr><td style="font-size:15px;line-height:1.6">${body}</td></tr>
<tr><td style="padding-top:24px;border-top:1px solid #E8DCCB;font-size:13px;color:#7A766A">
Bloom Yoga Ballina · 2/11 Westland Place, West Ballina NSW<br>
Questions? Just reply to this email. · <a href="${SITE}/account/" style="color:#A8502F">My Account</a></td></tr>
</table></td></tr></table></body></html>`;
}
const row = (k: string, v: string) =>
  `<tr><td style="padding:6px 0;color:#7A766A;width:42%">${esc(k)}</td><td style="padding:6px 0;font-weight:600">${v}</td></tr>`;
const table = (rows: string) => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:14px 0;border-top:1px solid #E8DCCB;border-bottom:1px solid #E8DCCB">${rows}</table>`;

// The text that goes with an offer email. A failed text never stops the email; the reason is kept on the outbox row.
async function offerText(o: any, m: any) {
  if (!["free_class_offer", "pass_finished"].includes(o.kind) || !m.sms || !m.phone) return null;
  try {
    const { data: s } = await db.from("theme_private").select("value").eq("key", "yoga_relay_secret").maybeSingle();
    const r = await fetch(RELAY, { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ secret: s?.value, sms: { to: m.phone, body: m.sms } }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j?.error || "relay " + r.status);
    return null;
  } catch (e) { console.error("offer sms", (e as Error).message); return "Text not sent: " + (e as Error).message; }
}

async function receipt(o: any) {
  const { data: p } = await db.from("payments")
    .select("id,amount_cents,currency,created_at,stripe_payment_intent_id,stripe_invoice_id,membership_id,products(name,kind,billing_interval),students(first_name,email)")
    .eq("id", o.payment_id).maybeSingle();
  if (!p) return null;
  const st: any = p.students, pr: any = p.products;
  const renewal = !!pr?.billing_interval;
  const ref = (p.stripe_payment_intent_id || p.stripe_invoice_id || p.id).slice(-10).toUpperCase();
  const html = layout("Your receipt", `<p>Hi ${esc(st?.first_name || "there")},</p>
<p>Thank you for your payment. Here is your receipt.</p>` + table(
    row("Item", esc(pr?.name || "Purchase") + (renewal ? ` <span style="font-weight:400;color:#7A766A">(billed every ${esc(pr.billing_interval)})</span>` : "")) +
    row("Amount paid", money(p.amount_cents, p.currency || "AUD")) +
    row("Date", esc(dayLong(p.created_at))) +
    row("Paid by", "Card (Stripe)") +
    row("Reference", esc(ref))) +
    (renewal ? `<p>Your ${esc(pr.name)} renews automatically each ${esc(pr.billing_interval)}. You can cancel any time by replying to this email.</p>` : "") +
    `<p>You can see your packages and classes any time in <a href="${SITE}/account/" style="color:#A8502F">My Account</a>.</p>${SIGNATURE}`);
  return { to: st?.email, subject: `Your receipt from Bloom Yoga Ballina – ${pr?.name || "purchase"}`, html };
}

async function booking(o: any) {
  const { data: b } = await db.from("class_bookings")
    .select("id,status,paid_with,student_pass_id,membership_id,students(first_name,email),class_sessions(kind,title,starts_at,ends_at,class_styles(name),locations(name,address,directions)),student_passes(products(name)),memberships(products(name))")
    .eq("id", o.booking_id).maybeSingle();
  if (!b) return null;
  if (b.status !== "booked") return { skip: "booking no longer active" };
  const st: any = b.students, c: any = b.class_sessions;
  const name = c?.title || c?.class_styles?.name || "Class";
  const loc = c?.locations;
  const used = (b as any).memberships?.products?.name || (b as any).student_passes?.products?.name ||
    ({ payment: "Paid separately", intro_offer: "First Class Free", comp: "Complimentary" } as Record<string, string>)[b.paid_with] || "";
  const isW = c?.kind === "workshop";
  const html = layout("You're booked!", `<p>Hi ${esc(st?.first_name || "there")},</p>
<p>Your spot is booked. We look forward to seeing you on the mat.</p>` + table(
    row(isW ? "Workshop" : "Class", esc(name)) +
    row("Date", esc(dayLong(c.starts_at))) +
    row("Time", esc(time(c.starts_at) + " to " + time(c.ends_at))) +
    row("Where", esc(loc?.address || "2/11 Westland Place, West Ballina")) +
    (used ? row("Booked with", esc(used)) : "")) +
    (loc?.directions ? `<p>${esc(loc.directions)}</p>` : "") +
    `<p>Please arrive 5 to 10 minutes early. Mats are provided, and please bring a water bottle.</p>` +
    `<p>Our yoga room is a small, enclosed space, so we kindly ask you not to wear perfume or other strong scents to class. Thank you!</p>` +
    (isW || b.paid_with === "payment"
      ? `<p><b>Can't make it?</b> Please reply to this email as soon as you can so we can offer your spot to someone else.</p>`
      : `<p><b>Can't make it?</b> You can cancel in <a href="${SITE}/account/" style="color:#A8502F">My Account</a>. Cancel 12 or more hours before the class and it goes back to your package; later than that is a late cancel.</p>`) +
    `${SIGNATURE}`);
  const when = new Intl.DateTimeFormat("en-AU", { timeZone: TZ, weekday: "short", day: "numeric", month: "short" }).format(new Date(c.starts_at));
  return { to: st?.email, subject: `You're booked: ${name}, ${when} at ${time(c.starts_at)}`, html };
}

// The last class of a pass with a set number of classes (3 Classes for $45, 5 Class Pass) has been checked in:
// offer the three ways to keep coming. The 5 Class Pass and Unlimited buttons open the payment window on the home page;
// a Drop In opens the timetable, because it is bought with a class.
async function passFinished(o: any) {
  const { data: sp } = await db.from("student_passes").select("id,students(first_name,email,phone),products(name)").eq("id", o.student_pass_id).maybeSingle();
  if (!sp) return null;
  const st: any = (sp as any).students;
  const passName = (sp as any).products?.name || "class pass";
  const { data: prods } = await db.from("products").select("slug,name,price_cents,billing_interval,is_active")
    .in("slug", ["drop-in", "5-class-pass", "unlimited"]).eq("is_active", true);
  const P: Record<string, any> = Object.fromEntries((prods || []).map((p: any) => [p.slug, p]));
  const blurb: Record<string, string> = {
    "drop-in": "One class, whenever it suits you.",
    "5-class-pass": "Five classes at $19 each, to use at your own pace.",
    "unlimited": "Best value. Come to as many classes as you like, billed weekly, no lock-in contract, cancel any time.",
  };
  const LINK: Record<string, [string, string]> = {
    "drop-in": [`${SITE}/timetable/?package=drop-in`, "Book a Drop In"],
    "5-class-pass": [`${SITE}/?buy=5-class-pass#pricing`, "Buy a 5 Class Pass"],
    "unlimited": [`${SITE}/?buy=unlimited#pricing`, "Join Unlimited"],
  };
  const option = (slug: string) => {
    const p = P[slug];
    if (!p) return "";
    const price = money(p.price_cents) + (p.billing_interval ? " a " + p.billing_interval : "");
    return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 12px;background:#F4EDE2;border-radius:6px"><tr>
<td style="padding:14px 16px"><div style="font-weight:700;font-size:16px">${esc(p.name)} <span style="color:#A8502F">${esc(price)}</span></div>
<div style="font-size:14px;color:#7A766A;padding:4px 0 10px">${esc(blurb[slug])}</div>
<a href="${LINK[slug][0]}" style="display:inline-block;background:#A8502F;color:#fff;text-decoration:none;border-radius:4px;padding:8px 16px;font-size:14px;font-weight:600">${LINK[slug][1]}</a></td></tr></table>`;
  };
  const html = layout("Keep your practice going", `<p>Hi ${esc(st?.first_name || "there")},</p>
<p>That was the last class of your ${esc(passName)}. I hope you've enjoyed your time on the mat at Bloom!</p>
<p>To keep coming to class, choose the option that suits you best. You can buy a 5 Class Pass or join Unlimited straight from the buttons below:</p>` +
    option("drop-in") + option("5-class-pass") + option("unlimited") +
    `<p>Or go to the <a href="${SITE}/timetable/" style="color:#A8502F">timetable</a> and click <b>Book now</b> next to the class you'd like to book to see all the options to choose from.</p>` +
    `<p>If you're not sure which is right for you, just reply to this email and I'll help.</p>${SIGNATURE}`, false);
  // Also a text with the options.
  const short = (slug: string, label: string) => P[slug] ? `${label} ${money(P[slug].price_cents)}${P[slug].billing_interval ? "/wk" : ""}` : "";
  const opts = [short("drop-in", "Drop In"), short("5-class-pass", "5 Class Pass"), short("unlimited", "Unlimited")].filter(Boolean);
  const sms = st?.phone ? `Hi ${st.first_name || "there"}, that was the last class on your ${passName}! To keep coming: ${opts.join(", ")}. At www.bloomyogaballina.com.au/timetable, click Book now next to the class you'd like to book to see all the options to choose from. xo Selin` : null;
  return { to: st?.email, subject: `Your ${passName} is complete – here's how to keep going`, html, sms, phone: st?.phone || null };
}

// After someone attends their First Class Free: Selin's 3 Classes for $45 offer (her wording), sent once the class is over.
async function freeClassOffer(o: any) {
  const { data: st } = await db.from("students").select("first_name,email,phone").eq("id", o.student_id).maybeSingle();
  if (!st) return null;
  const { data: had } = await db.from("student_passes").select("id,products!inner(slug)").eq("student_id", o.student_id).eq("products.slug", "3-for-45").limit(1);
  if (had?.length) return { skip: "already has a 3 Classes for $45" };
  const name = esc(st.first_name || "there");
  const html = layout(`${st.first_name || "Hi"}, lovely to meet you today!`, `<p>Hi ${name},</p>
<p>It was wonderful to spend time with you in class. We hope you enjoyed it!</p>
<p>As a thank you for showing up and being part of the Bloom Yoga Ballina community, we would love to extend a special offer:</p>
<p style="font-family:Georgia,'Times New Roman',serif;font-size:20px;color:#A8502F;margin:18px 0">3 CLASS PASS FOR $45<br><span style="font-family:Helvetica,Arial,sans-serif;font-size:14px;color:#7A766A">(normally $60, you save $15)</span></p>
<p>This offer is only valid for one week from now, but once booked, it never expires. Even if you are going away or have a specific start date in mind, you can still purchase this special one-time offer now and start when you are ready.</p>
<p>We've reserved this offer for you for the next week only:</p>
<p><a href="${SITE}/three-for-45/" style="display:inline-block;background:#A8502F;color:#fff;text-decoration:none;border-radius:4px;padding:12px 22px;font-size:15px;font-weight:600">Get my 3 Class Pass for $45</a></p>
<p>We'll also be in your inbox each week with the theme for upcoming classes, so you always know what to expect before you arrive.</p>
<p>We're always here if you have any questions or suggestions.</p>
<p>Hope to see you back on the mat soon,</p>
${SIGNATURE}`);
  return { to: st.email, subject: `${st.first_name || "Hi"}, lovely to meet you today!`, html,
    // Also a text, so they know the offer is waiting in their inbox (it may land in Gmail's Promotions tab).
    sms: st.phone ? `Hi ${st.first_name || "there"}, lovely to have you in class today! Your 3 classes for $45 offer is in your inbox. Book here: www.bloomyogaballina.com.au/three-for-45 xo Selin` : null,
    phone: st.phone || null };
}

// The studio cancelled a class (or this booking): tell the student, and what happens to the class they booked with.
async function classCanceled(o: any) {
  const { data: b } = await db.from("class_bookings")
    .select("id,status,paid_with,student_passes(products(name)),memberships(products(name)),students(first_name,email),class_sessions(kind,title,starts_at,ends_at,cancel_reason,class_styles(name))")
    .eq("id", o.booking_id).maybeSingle();
  if (!b) return null;
  if (!["canceled", "late_cancel"].includes(b.status)) return { skip: "booking is active again" };
  const st: any = b.students, c: any = b.class_sessions;
  const name = c?.title || c?.class_styles?.name || "class";
  const when = `${dayLong(c.starts_at)}, ${time(c.starts_at)} – ${time(c.ends_at)}`;
  const pkg = (b as any).student_passes?.products?.name;
  const back = b.paid_with === "intro_offer"
    ? "Your First Class Free is still yours, so you can book it again for another class."
    : pkg ? `The class has gone back to your ${esc(pkg)}, so you can use it for another class.`
    : (b as any).memberships ? "Your membership is unchanged." : "If you paid for this class, just reply to this email and we'll sort it out for you.";
  const html = layout("Your class is cancelled", `<p>Hi ${esc(st?.first_name || "there")},</p>
<p>I'm sorry to let you know that your ${esc(name)} class has been cancelled, so your booking is cancelled too.</p>` +
    table(row("Class", esc(name)) + row("When", esc(when))) +
    `<p>${back} Bloom Yoga Ballina's classes begin in February, and you can see the timetable and book at <a href="${SITE}/timetable/" style="color:#A8502F">bloomyogaballina.com.au/timetable</a>.</p>
<p>I'm sorry for any inconvenience. If you have any questions, just reply to this email.</p>
<p>I hope to see you on the mat soon,</p>
${SIGNATURE}`);
  return { to: st?.email, subject: `Your ${name} class on ${dayLong(c.starts_at).replace(/ \d{4}$/, "")} is cancelled`, html };
}

Deno.serve(async () => {
  const key = Deno.env.get("BLOOM_RESEND_API_KEY");
  if (!key) {
    await db.from("email_outbox").update({ status: "skipped", error: "email sending not set up yet" }).eq("status", "pending");
    return new Response(JSON.stringify({ waiting: "BLOOM_RESEND_API_KEY not set" }), { headers: { "Content-Type": "application/json" } });
  }
  const since = new Date(Date.now() - 2 * 864e5).toISOString();
  const { data: queue } = await db.from("email_outbox").select("*").eq("status", "pending").gte("created_at", since).lte("send_after", new Date().toISOString())
    .lt("attempts", 5).order("created_at").limit(25);
  let sent = 0;
  for (const o of queue || []) {
    // Claim it, so two runs at once never send the same email twice.
    const { data: claimed } = await db.from("email_outbox").update({ attempts: o.attempts + 1 })
      .eq("id", o.id).eq("attempts", o.attempts).eq("status", "pending").select("id");
    if (!claimed?.length) continue;
    try {
      const m: any = o.kind === "receipt" ? await receipt(o) : o.kind === "pass_finished" ? await passFinished(o) : o.kind === "free_class_offer" ? await freeClassOffer(o) : o.kind === "class_canceled" ? await classCanceled(o) : await booking(o);
      if (!m || m.skip || !m.to) {
        await db.from("email_outbox").update({ status: "skipped", error: m?.skip || "no email address" }).eq("id", o.id);
        continue;
      }
      const r = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" },
        body: JSON.stringify({ from: FROM, to: [m.to], reply_to: REPLY_TO, subject: m.subject, html: m.html }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j?.message || "Resend " + r.status);
      await db.from("email_outbox").update({ status: "sent", sent_at: new Date().toISOString(), to_email: m.to, subject: m.subject, provider_id: j.id, error: await offerText(o, m) }).eq("id", o.id);
      sent++;
    } catch (e) {
      const last = o.attempts + 1 >= 5;
      await db.from("email_outbox").update({ status: last ? "failed" : "pending", error: (e as Error).message }).eq("id", o.id);
    }
  }
  return new Response(JSON.stringify({ sent }), { headers: { "Content-Type": "application/json" } });
});
