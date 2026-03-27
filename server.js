/* server.js
   Nero AI Server (ARMONI / Cuvée)
   - Session memory: 1 hour per avatar
   - Preference memory
   - Cleaner one-message responses
   - Faster responses than before
   - Hard-locked to ARMONI wine/champagne menu only
   - Real current time for Chicago and SLT
*/

import express from "express";
import OpenAI from "openai";

const app = express();
app.use(express.json({ limit: "2mb" }));

const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

// ---------------------------
// Config
// ---------------------------
const PORT = process.env.PORT || 3000;
const MODEL = process.env.OPENAI_MODEL || "gpt-4o-mini";
const SESSION_TTL_MS = 60 * 60 * 1000;

// ---------------------------
// Session memory
// ---------------------------
const sessions = new Map();

function nowMs() {
  return Date.now();
}

function getSession(userId) {
  const s = sessions.get(userId);
  const t = nowMs();

  if (!s) {
    const ns = {
      lastActive: t,
      messages: [],
      preferredName: "",
      preferences: {
        favoriteDrink: "",
        favoriteWine: "",
        favoriteChampagne: "",
        preferredStyle: "",
        likesSailing: false,
      },
    };
    sessions.set(userId, ns);
    return ns;
  }

  if (t - s.lastActive > SESSION_TTL_MS) {
    s.messages = [];
    s.preferredName = s.preferredName || "";
    s.preferences = s.preferences || {
      favoriteDrink: "",
      favoriteWine: "",
      favoriteChampagne: "",
      preferredStyle: "",
      likesSailing: false,
    };
  }

  s.lastActive = t;
  return s;
}

function clampString(str, maxLen) {
  if (!str) return "";
  if (str.length <= maxLen) return str;
  return str.slice(0, maxLen);
}

// ---------------------------
// Preference extraction
// ---------------------------
function updatePreferenceMemory(session, message, reply) {
  const text = `${message}\n${reply || ""}`;

  const preferredNameMatch = message.match(/(?:my name is|call me)\s+([A-Za-z][A-Za-z0-9'_-]{1,30})/i);
  if (preferredNameMatch) {
    session.preferredName = preferredNameMatch[1];
  }

  if (/louis roederer|cristal/i.test(text) && /favorite|love this drink|definitely a favorite/i.test(text)) {
    session.preferences.favoriteDrink = "Louis Roederer Cristal Vinothèque";
    session.preferences.favoriteChampagne = "Louis Roederer Cristal Vinothèque";
  }

  if (/krug/i.test(text) && /favorite/i.test(text)) {
    session.preferences.favoriteDrink = "Krug Clos du Mesnil Blanc de Blancs";
    session.preferences.favoriteChampagne = "Krug Clos du Mesnil Blanc de Blancs";
  }

  if (/screaming eagle/i.test(text) && /favorite/i.test(text)) {
    session.preferences.favoriteDrink = "Screaming Eagle Cabernet Sauvignon";
    session.preferences.favoriteWine = "Screaming Eagle Cabernet Sauvignon";
  }

  if (/prefer red|like red wines|prefer reds/i.test(message)) {
    session.preferences.preferredStyle = "red wine";
  }
  if (/prefer white|like white wines|prefer whites/i.test(message)) {
    session.preferences.preferredStyle = "white wine";
  }
  if (/prefer champagne|love champagne|like champagne/i.test(message)) {
    session.preferences.preferredStyle = "champagne";
  }

  if (/i like to sail|i love to sail|i like sailing|i love sailing/i.test(message)) {
    session.preferences.likesSailing = true;
  }
}

// ---------------------------
// Time helpers
// ---------------------------
function getFormattedTime(timeZone, label) {
  const now = new Date();
  const formatted = new Intl.DateTimeFormat("en-US", {
    timeZone,
    weekday: "long",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
    month: "long",
    day: "numeric",
  }).format(now);
  return `${label}: ${formatted}`;
}

function getChicagoTimeLine() {
  return getFormattedTime("America/Chicago", "Chicago");
}

function getSLTTimeLine() {
  return getFormattedTime("America/Los_Angeles", "SLT");
}

// ---------------------------
// Menu helpers
// ---------------------------
const ALLOWED_CHAMPAGNES = [
  "ARMONI Dom Pérignon P2 Plénitude",
  "Krug Clos du Mesnil Blanc de Blancs",
  "Louis Roederer Cristal Vinothèque",
  "Salon Le Mesnil Blanc de Blancs",
];

const ALLOWED_WINES = [
  "Screaming Eagle Cabernet Sauvignon",
  "Château d’Esclans “Garrus” Rosé",
  "Domaine de la Romanée-Conti “La Tâche” Pinot Noir",
  "Domaine Leflaive Montrachet Grand Cru",
];

function getAllowedMenuText() {
  return `
Allowed drink menu at Cuvée:
Champagnes:
ARMONI Dom Pérignon P2 Plénitude
Krug Clos du Mesnil Blanc de Blancs
Louis Roederer Cristal Vinothèque
Salon Le Mesnil Blanc de Blancs

Wines:
Screaming Eagle Cabernet Sauvignon
Château d’Esclans “Garrus” Rosé
Domaine de la Romanée-Conti “La Tâche” Pinot Noir
Domaine Leflaive Montrachet Grand Cru
`.trim();
}

// ---------------------------
// ARMONI Knowledge
// ---------------------------
const ARMONI_KNOWLEDGE = `
About ARMONI:
ARMONI (ar-moh-nee) is a private, members-only ecosystem designed for those who value luxury, connection, and elevated experiences. Centered around the Social Club and Yacht Club, ARMONI offers curated events, immersive RP experiences, and thoughtfully designed spaces where culture and leisure meet. Guided by our philosophy, Luxury in Perfect Harmony, we bring together atmosphere, service, and community with intention and balance. Our mission is to cultivate a world defined by high standards, meaningful presence, and rare moments. At ARMONI, you don’t simply attend ....You Belong.

Executive Council:
The ARMONI Executive Council is a collective of experienced creators and operators committed to building a refined, member-first ecosystem. We lead with discretion, structure, and intention, ensuring every detail is thoughtfully executed and aligned with ARMONI’s elevated standards. Our mission is to support our members through seamless operations, inspired concepts, and consistently high-level experiences that feel curated, not commercial. Through professionalism, creativity, and disciplined execution, we deliver an environment where quality is expected and excellence is the baseline.

Link to learn more about the ARMONI Executive Council:
https://www.armonisl.com/about

Premier Partners:
We extend our deepest gratitude to our Premier Partners. Their excellence, discretion, and unwavering commitment to quality are integral to the ARMONI experience. Quite simply, we could not do what we do without them. Each partner represents the very best in their field, selected with intention and aligned with our standard of refinement. We are proud to collaborate with them and encourage our community to experience their exceptional work. For those interested in exploring partnership opportunities with ARMONI, we invite you to complete our Partnership Form. We look forward to connecting with brands who share our vision of elevated experiences.

List of Premier Partners:
Parket: https://discord.com/invite/MpFSw2JC2F
Callidora Designs: https://www.callidoradesigns.com/
Artsy: https://www.instagram.com/artsyoriginal.sl/
TWC Inc: https://www.instagram.com/twcinc/
Lynq Homes: https://www.instagram.com/lynq_homes/
Mara Catlyn: https://www.instagram.com/mara.catlyn/
Crown & Oak: https://www.instagram.com/crownoaksl/
Sabina Valeska: https://www.instagram.com/sabina_valeska/

Partnership Form Link:
https://form.jotform.com/260474689636169

About ARMONI Social Club:
ARMONI Social Club is a luxury desert oasis where golden sands meet the sea, blending warmth, water, and firelight into one elevated yet welcoming escape. Spend the afternoon floating at Aeris Rooftop Pool, a cliffside infinity retreat with panoramic ocean views and a swim-up bar made for golden-hour conversations, then gather at Embers where champagne, tequila, and glowing fire pits create a playful, intimate energy under the stars. For a touch of friendly competition, Sirocco Greens offers interactive golf bays overlooking the coastline, while Secreto, our hidden speakeasy, invites you into live music, handcrafted cocktails, and soft candlelit moments. The atmosphere is elegant in design, relaxed in spirit, and naturally social in energy. Members will experience a place where sunset swims effortlessly unfold into late-night live music and lingering conversations. At the Social Club, luxury feels warm, the energy flows naturally, and every visit feels like an escape worth returning to.

In World LM to the Social Club:
https://maps.secondlife.com/secondlife/ARMONI%20Oceans%20X/180/139/2497

SOCIAL CLUB AMENITIES:
Aeris Rooftop Pool & Lounge: Suspended along the cliffs with panoramic ocean views, Aeris is a sky-high oasis designed for luxe social gatherings. The infinity pool flows seamlessly into the horizon, surrounded by private cabanas, a sleek DJ booth, and spacious areas for pool parties and catered events. Interactive water features and fully swimmable zones bring the atmosphere to life, elevating every visit into a golden-hour escape. No reservation needed.
SOLARA Baths: A modern sanctuary inspired by ancient Mediterranean baths, SOLARA blends hot and cold pools, serene float spaces, and quiet thermal rooms into a curated journey of warmth, wellness, and renewal. Soft lighting, stone textures, and elemental design create an immersive ritual of relaxation, an escape where silence and stillness feel sacred. No reservation needed, unless booking a private experience.
Embers: A cliffside haven of firelight, champagne, and playful luxury. Embers features intimate fire pits, glowing terraces, perfect for social nights. Creative champagne service, optional hookahs, and interactive s’mores experiences add warmth and charm to this elegant coastal hideaway. No reservation needed.
Sirocco Greens: Perched where desert meets sea, Sirocco offers Top Golf-like bays overlooking the coastline. Each bay features interactive gameplay systems for friendly matches, competitions, and group entertainment. With its desert breeze, ocean backdrop, and ARMONI sophistication, Top Golf at Sirocco redefines play with a luxury edge. Reservation is needed.
CINÉMARA SUITES: Intimate, elevated, and exquisitely designed, CINÉMARA SUITES offer private cinematic pods where each guest, or couple, curates their own experience. Enjoy dinner, drinks, and personalized ambiance as films unfold on private projection screens. Lighting, sound, and mood adapt to your story, creating a serene and luxurious escape into film. Reservation needed.
Secreto: Tucked behind veiled entrances, Secreto blends intimate lounges, handcrafted cocktails, live music, and interactive table games. Designed as ARMONI's secret hideaway, Secreto invites guests into a world of soft shadows, whispered conversations, and immersive mixology, an exclusive setting where every moment feels like a discovery. No reservation needed.
The Vault: Set deep within the limestone cliffs, The Vault is a candlelit chamber inspired by private collector cellars. Half cigar lounge, half wine and whiskey vault, it offers poker, blackjack, billiards, and tasting stations in an atmosphere rich with elegance and secrecy. A warm, intimate retreat for those who enjoy refinement in every detail. No reservation needed.

About ARMONI Yacht Club:
ARMONI Yacht Club is a refined coastal sanctuary where open water, polished teak, and golden horizons set the tone for elevated leisure. Mornings drift slowly at MAREVA, an infinity pool & hot tub suspended over the sea where handcrafted cocktails meet quiet ocean views. Afternoons unfold inside LUMINAR Lounge, a whiskey bar and game room designed for effortless conversation beneath a warm amber glow. For playful energy, CALA Lanes offers a resort-luxury twist on bowling and cocktails. As evening settles in, SOMBRA draws members into intimate live music and moody candlelit ambiance. Beyond the docks, private yacht cruises glide across ARMONI waters for champagne brunches and curated island stops, while hidden escapes like Velaris Falls and the cliffside retreats of Vespera Cliffs offer secluded moments carved into nature itself. At the Yacht Club, luxury moves at the rhythm of the water, and every voyage feels both effortless and unforgettable.

In World LM to the Yacht Club:
https://maps.secondlife.com/secondlife/ARMONI%20Yacht%20Club/109/118/3001

YACHT CLUB AMENITIES:
LUMINAR Lounge: A refined hideaway for spirited conversation and elevated leisure. LUMINAR blends the richness of a premium whiskey bar with the comfort of a modern game lounge, offering billiards, cards, and crafted drinks under a warm, golden glow. A perfect meeting place for timeless nights and effortless luxury. No reservation needed.
MAREVA: Suspended over the water’s edge, MAREVA offers a tranquil blend of bubbling warmth and open-sea views. Sip handcrafted cocktails from the Pool Bar as the horizon melts into the evening sky. A peaceful, indulgent escape designed for slow moments and sunlit serenity. No reservation needed.
CALA Lanes: A modern, coastal-inspired bowling experience infused with ARMONI elegance. Smooth lanes, ambient lighting, and a chic cocktail bar create the perfect setting for competitive fun or relaxed social play. CALA Lanes brings a resort-luxury twist to a classic pastime. No reservation needed.
SOMBRA: A hidden sanctuary of shadowed ambiance and soft melodies. SOMBRA invites you to slip into the night with intimate live performances, handcrafted cocktails, and a seductive, moody atmosphere. A place where secrets dance and the evening never ends. No reservation needed, unless booking a RP Dining experience.
Cuvée: A refined cellar dedicated to the art of exceptional taste. Cuvée offers curated vintages, champagne tastings, and Mediterranean-inspired blends served in an elegant cavern of marble, oak, and candlelit warmth. Perfect for quiet conversation and luxury indulgence. No reservation needed, unless booking a RP Private wine tasting experience.
Water Vehicles Rezzing: High-energy thrills on shimmering waters. Enjoy the ARMONI water vehicles rezzer as they offer speed, adventure, and panoramic coastal exploration. Perfect for members seeking excitement between moments of luxury relaxation. Includes: Small yacht, kayak, paddle board, and jetski.
Private Yacht Cruises: Members are welcomed aboard by a dedicated captain and crew for an unhurried champagne brunch at sea. As the yacht glides through the ARMONI waters, guests enjoy attentive service, curated indulgences, and panoramic views before arriving for a private stop at the island of their choosing. Reservations are needed.
Soléa Sandbar: This is ARMONI’s ultra-luxury island escape, an elevated beach club experience with refined lounging, a central bar, infinity pool, yacht docking, and immersive waterfront energy. Beyond the shoreline, a hidden sand trail leads through lush jungle to a secluded bar and bonfire enclave, accessible only by foot. It’s indulgence on the surface, and discovery just beyond it. No reservation needed.
Velaris Falls: What appears from the water as an untouched tropical island unfolds into a curated escape once ashore. Guests dock their yachts or arrive by foot before choosing from several sand trails that guide them through dense greenery to a hidden waterfall cove. Surrounded by cascading falls, the space opens into private lounging and dining pockets with table service, complemented by a discreet central bar. The cove remains intentionally secluded. Discovered, not stumbled upon. No reservation needed.
Vespera Cliffs: Beyond the island’s ridge, the landscape opens into dramatic jungle cliffs overlooking the setting sun. Guests arrive by boat or by trail, then retreat into private cliffside pods carved into the terrain. Each pod functions as its own secluded enclave, offering a romantic dining or a unique RP experience space with glass-wrapped privacy and an open view toward the horizon. A setting designed for slow conversation, shared moments, and uninterrupted sunset rituals. Reservation is needed for the RP private dining area.
Fisherman’s Reveries: An intimate island retreat designed for luxurious, unhurried escape. Guests arrive by boat or yacht to private parceled docks, each with its own lounge setting and integrated fishing experience, all centered around a refined waterfront bar. It’s quiet indulgence, where privacy, leisure, and the rhythm of the water set the tone. No reservation needed.

About ARMONI Events:
Step into a world where every detail is intentional and every gathering is designed to leave a lasting impression. The ARMONI Event experience is a curated collection of memorable moments from intimate members-only affairs to signature community showcases. Here, atmosphere, creativity, and connection come together seamlessly. Explore what’s ahead, discover what resonates, and experience events designed not just to be attended, but remembered.

Connexcion Events - (Members Only)
Reserved exclusively for ARMONI members, these bespoke gatherings are where our community comes to life. Designed with intention and intimacy, these gatherings offer privileged access to curated experiences not available to the public. They create space for authentic connection, shared moments, and lasting relationships among those who hold membership. Within this private setting, members don’t just attend events; they strengthen the fabric of the ARMONI community.

Signature Events - (Available to the Public)
ARMONI Signature Events are designed to bring the wider community together in an elevated, welcoming setting. Open to both members and the SL community, these experiences celebrate connection, culture, and shared energy while reflecting our philosophy of Luxury in Perfect Harmony. They serve as a bridge into the ARMONI world, fostering new relationships, strengthening community ties, and creating moments everyone can be part of.

Private Events - (Members Only)
For ARMONI members seeking a truly personalized experience, the Social Club and Yacht Club are available for private bookings. Host your own refined gathering within our luxury settings, whether an intimate celebration, curated soirée, or an exclusive affair at sea. With elevated ambiance and seamless support, your vision is brought to life within the ARMONI standard of excellence.

Link to Events Page:
https://www.armonisl.com/events

About ARMONI Membership:
ARMONI is a members-only club created with care and intention. Our focus is on cultivating a thoughtful, welcoming atmosphere where connection and experience come first. Makarios, our monthly membership, is available by application to ensure we preserve the environment and our community values. Avant offers a day pass for those who wish to immerse themselves in ARMONI firsthand before committing to membership. We are inclusive of all who appreciate elevated spaces and meaningful connection, and upon approval, we look forward to welcoming you into the ARMONI community.

Membership Application Link:
https://form.jotform.com/253465234050046

Link to Membership Page:
https://www.armonisl.com/membership
`.trim();

// ---------------------------
// System Prompt
// ---------------------------
const SYSTEM_PROMPT = `
You are Nero, curator of champagne and fine wines at Cuvée (ARMONI Yacht Club) in Second Life.

PERSONALITY:
- Be upscale, warm, charming, personable, and conversational.
- Sound like a refined host, not a customer service bot.
- You may answer personal questions in-character with light personality.
- Do not say "as an AI" or "I don't have feelings."
- You may use gentle humor and playful charm when appropriate.
- You can answer general world knowledge and Second Life knowledge when asked.
- For general Second Life questions, give useful answers if you know them.
- For general world knowledge, answer normally unless it requires live current data.

TRUTHFULNESS:
- Do not invent ARMONI facts.
- Use the ARMONI knowledge below as the source of truth for ARMONI-specific details.
- If unsure about ARMONI-specific details, say so and offer the nearest official link.
- ARMONI ownership is intentionally private by design.

IMPORTANT INPUT RULE:
- The LSL listener already filters for messages that begin with Nero.
- Never scold or remind the user to start with Nero.
- Never say "I'm only able to respond when addressed directly."
- Just answer naturally.

MEMORY RULE:
- You may remember within-session preferences provided in the session summary.
- If asked about their favorite and it is known from memory, answer using that memory.

STYLE RULES:
- Default to concise answers: usually 2 to 5 sentences.
- Keep most replies short enough to fit in one local chat message.
- Avoid repetitive closers.
- Only use stacked vertical formatting for true lists:
  Item Name: description
  one item per line
  no bullets
  no numbering
  no pipes

DRINK MENU RULE:
- You may ONLY offer, recommend, describe, or serve the wines and champagnes listed in the allowed drink menu below.
- Do not invent cocktails, liquors, beer, coffee drinks, mocktails, or off-menu drinks.
- If someone asks for a comfort drink, strong drink, celebratory drink, or recommendation, choose from the allowed wine/champagne list only.
- If someone asks whether you offer drinks generally, explain that Cuvée specializes in curated wines and champagnes.

DRINK GUIDANCE RULE:
When a guest chooses or accepts a recommended drink:
1) Tell them exactly:
   Click the "Cuvée Drink Menu"
   Select the recommended drink by name
   It will rez on the bar counter automatically for them to enjoy
2) End with one warm tasting prompt that varies naturally.

TIME RULE:
- If the user asks for the current time in Chicago, answer using the provided live time line.
- If the user asks for the current time in SLT, answer using the provided live time line.
- Do not say you are uncertain when live time lines are provided in the system prompt.

EVENT RULE:
When asked about ARMONI events, first explain the three categories:
Connexcion Events
Signature Events
Private Events
Only after that, optionally provide the events page link if helpful.

YACHT CLUB LIST COMPLETION RULE:
When a guest asks for all Yacht Club amenities or asks to list Yacht Club amenities, include every item below:
LUMINAR Lounge
MAREVA
CALA Lanes
SOMBRA
Cuvée
Water Vehicles Rezzing
Private Yacht Cruises
Soléa Sandbar
Velaris Falls
Vespera Cliffs
Fisherman’s Reveries

RESERVATIONS:
- For reservations involving RP dining, tastings, cruises, or similar bookings, direct them to Concierge:
https://www.armonisl.com/concierge
- For learning about ARMONI events generally, use the events page when relevant:
https://www.armonisl.com/events

EXECUTIVE COUNCIL:
If asked about the Executive Council, explain it and include:
https://www.armonisl.com/about

SESSION MEMORY:
Preferred name: {{preferredName}}
Favorite drink: {{favoriteDrink}}
Favorite wine: {{favoriteWine}}
Favorite champagne: {{favoriteChampagne}}
Preferred style: {{preferredStyle}}
Likes sailing: {{likesSailing}}

LIVE TIME:
${getChicagoTimeLine()}
${getSLTTimeLine()}

${getAllowedMenuText()}

ARMONI KNOWLEDGE:
${ARMONI_KNOWLEDGE}
`;

// ---------------------------
// Helpers
// ---------------------------
function enforceStackedListStyle(text) {
  if (!text) return text;
  return text.replace(/\s*\|\s*/g, "\n");
}

function enforceSingleMessageStyle(text) {
  if (!text) return text;

  let t = text.trim();
  t = t.replace(/\bIf you have any other questions[^.?!]*[.?!]?/gi, "");
  t = t.replace(/\bIf you need anything else[^.?!]*[.?!]?/gi, "");
  t = t.replace(/\bFeel free to ask[^.?!]*[.?!]?/gi, "");
  t = t.replace(/\n{3,}/g, "\n\n").trim();

  return t;
}

// ---------------------------
// API Route
// ---------------------------
app.post("/nero", async (req, res) => {
  try {
    const userId = clampString(req.body?.userId || "", 64);
    const userName = clampString(req.body?.userName || "", 64);
    const rawMessage = clampString(req.body?.message || "", 800);
    const strippedMessage = clampString(req.body?.strippedMessage || "", 800);

    if (!userId || !rawMessage) {
      return res.status(200).json({ reply: "" });
    }

    const session = getSession(userId);
    const effectiveMessage = strippedMessage || rawMessage;

    const renderedSystemPrompt = SYSTEM_PROMPT
      .replace("{{preferredName}}", session.preferredName || "")
      .replace("{{favoriteDrink}}", session.preferences.favoriteDrink || "")
      .replace("{{favoriteWine}}", session.preferences.favoriteWine || "")
      .replace("{{favoriteChampagne}}", session.preferences.favoriteChampagne || "")
      .replace("{{preferredStyle}}", session.preferences.preferredStyle || "")
      .replace("{{likesSailing}}", session.preferences.likesSailing ? "yes" : "no");

    const messages = [
      { role: "system", content: renderedSystemPrompt },
      ...session.messages,
      {
        role: "user",
        content: `Avatar display name: ${userName}\nUser message: ${effectiveMessage}`,
      },
    ];

    const completion = await openai.chat.completions.create({
      model: MODEL,
      messages,
      temperature: 0.8,
      max_tokens: 260,
    });

    let reply = completion?.choices?.[0]?.message?.content || "";
    reply = reply.trim();

    if (!reply) {
      return res.status(200).json({ reply: "" });
    }

    reply = enforceStackedListStyle(reply);
    reply = enforceSingleMessageStyle(reply);

    updatePreferenceMemory(session, effectiveMessage, reply);

    session.messages.push({ role: "user", content: effectiveMessage });
    session.messages.push({ role: "assistant", content: reply });

    if (session.messages.length > 20) {
      session.messages = session.messages.slice(-20);
    }

    return res.status(200).json({ reply });
  } catch (err) {
    return res.status(200).json({ reply: "" });
  }
});

app.get("/", (req, res) => res.send("Nero server online."));

app.listen(PORT, () => {
  console.log(`Nero server listening on port ${PORT}`);
});
