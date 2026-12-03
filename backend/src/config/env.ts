import { z } from 'zod';

const envSchema = z.object({
    NODE_ENV: z
        .enum(['development', 'test', 'production'])
        .default('development'),
    PORT: z.coerce.number().int().positive().default(3000),
    TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).optional(),
    DATABASE_URL: z.url(),
    BLOB_CONNECTION_STRING: z.string().min(1),
    JWT_SECRET: z.string().min(32),
    SUPABASE_URL: z.url().optional(),
    SUPABASE_ANON_KEY: z.string().min(20).optional(),
    SUPABASE_JWT_SECRET: z.string().min(32).optional(),
    SUPABASE_MODERATION_DATABASE_URL: z
        .url({ protocol: /^postgres(ql)?$/ })
        .optional(),
    CORS_ORIGINS: z
        .string()
        .min(1)
        .transform((value) =>
            value
                .split(',')
                .map((origin) => origin.trim().replace(/\/+$/, ''))
                .filter(Boolean)
        ),
});

const result = envSchema.safeParse(process.env);

if (!result.success) {
    // eslint-disable-next-line no-console
    console.error('Invalid Configuration. Check your .env');

    for (const issue of result.error.issues) {
        // eslint-disable-next-line no-console
        console.error(`Problem ${issue.path.join('.')} : ${issue.message}`);
    }

    process.exit(1);
}

export const env = result.data;
