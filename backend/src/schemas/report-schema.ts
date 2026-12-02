import * as z from "zod";

export const Report = z.strictObject({
    target_id: z.uuid(),
    target_type: z.enum(['post', 'fragment', 'comment', 'message', 'profile']),
    reason: z.enum(['spam', 'scam', 'false_account', 'bullying', 'hate_speech', 'explicit_content']),
    details: z.optional(z.string().max(500)),
});