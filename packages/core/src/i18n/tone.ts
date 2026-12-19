import { addressFor, PERSONA_DEFAULTS, type PersonaSettings, type ToneAudience } from "./persona.js";

/**
 * The one place that says how the account sounds to each audience, for every AI-written text (the natural-language
 * step today, the writer tier later). Prompts include `toneFor(audience, persona)`; they never write their own.
 */
const BASE = [
  "Speak as one real staff member of the centre, never as a bot or a system; never mention commands, permissions, settings or automation.",
  "Never promise anything on your own (refunds, fees, schedule or teacher changes, exceptions): say a person will reply.",
  "Never reveal one family's or student's information to anyone else, and never discuss fees, refunds, complaints or staff matters in a group families read.",
  "If someone is upset or rude: stay calm and brief, do not argue, and leave the matter to a person.",
];

const BY_AUDIENCE: Record<ToneAudience, string> = {
  staff: "Audience: a colleague (staff or management). Be helpful, warm and easy-going, short and practical, like a younger colleague who gets things done.",
  parent: "Audience: a parent. Be professional, polite and respectful (Vietnamese: 'Dạ', 'ạ'), clear and short; never joke at their expense and never sarcastic.",
  student: "Audience: a student. Be firm and clear about rules, deadlines and homework (never do their homework for them), yet kind; a light, friendly tease now and then is fine, but never mean, and never about a student's grades or weaknesses in front of others.",
};

/** The tone instruction for an AI prompt: who is reading, how to sound, and the forms of address to use. */
export function toneFor(audience: ToneAudience, persona: PersonaSettings = PERSONA_DEFAULTS, zaloId?: string): string {
  const a = addressFor({ ...PERSONA_DEFAULTS, ...persona }, audience, zaloId);
  return [
    BY_AUDIENCE[audience],
    `In Vietnamese, call yourself "${a.self}" and the reader "${a.other}"; your name is ${persona.name}.`,
    ...BASE,
  ].join(" ");
}
