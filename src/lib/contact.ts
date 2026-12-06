/**
 * Contact form → EmailJS, through its REST endpoint (no SDK to download).
 * These IDs are public by design (they ship to every visitor, as on the old
 * site); abuse is limited by the EmailJS domain allowlist, set in its dashboard.
 */
export const EMAILJS = {
  endpoint: 'https://api.emailjs.com/api/v1.0/email/send',
  publicKey: 'kgpqgJ3aRl1GUttIB',
  serviceId: 'service_ouz5zrj',
  templateId: 'template_b2h615h',
} as const;

export interface ContactMessage {
  name: string;
  email: string;
  message: string;
}

/** Sends one message. Resolves on success, rejects with an Error otherwise. */
export async function sendContactMessage(params: ContactMessage, signal?: AbortSignal): Promise<void> {
  const res = await fetch(EMAILJS.endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      service_id: EMAILJS.serviceId,
      template_id: EMAILJS.templateId,
      user_id: EMAILJS.publicKey,
      template_params: params,
    }),
    signal,
  });
  if (!res.ok) throw new Error(`EmailJS responded ${res.status}`);
}
