export type Reason =
    | 'spam'
    | 'scam'
    | 'false account'
    | 'bullying'
    | 'hate speech'
    | 'explicit content';

export type Outcome =
    | { action: 'dismiss'; notes: string }
    | { action: 'hide_content'; notes: string }
    | { action: 'warn'; notes: string }
    | { action: 'suspend'; days: number; notes: string }
    | { action: 'ban'; notes: string };

export interface DemoUser {
    id: string;
    username: string;
    fullName: string;
    email: string;
    suspendedDays?: number;
    banned?: boolean;
}

export interface DemoPost {
    id: string;
    authorId: string;
    description: string;
    hidden?: boolean;
}

export interface Target {
    type: 'post' | 'profile';
    id: string;
}

export interface HistoryReport {
    id: string;
    reporterId: string;
    target: Target;
    reason: Reason;
    details?: string;
    daysAgo: number;
    outcome: Outcome;
}

export interface PendingReport {
    id: string;
    reporterId: string;
    target: Target;
    reason: Reason;
    details?: string;
    hoursAgo: number;
}

const demoId = (n: number) =>
    `de0d0000-0000-4000-8000-${n.toString().padStart(12, '0')}`;

const DOMAIN = 'friendframe-demo.invalid';

const person = (
    n: number,
    username: string,
    fullName: string,
    extra: Partial<DemoUser> = {}
): DemoUser => ({
    id: demoId(n),
    username,
    fullName,
    email: `${username}@${DOMAIN}`,
    ...extra,
});

export const CARLA = person(1, 'carla_demo', 'Carla Méndez');
export const DIEGO = person(2, 'diego_demo', 'Diego Ríos');
export const ELENA = person(3, 'elena_demo', 'Elena Vargas', {
    suspendedDays: 5,
});
export const FER = person(4, 'fer_demo', 'Fernanda Ortiz');
export const GABO = person(5, 'gabo_demo', 'Gabriel Soto', { banned: true });
export const HUGO = person(6, 'hugo_demo', 'Hugo Navarro');

export const EXTRA_USERS = [CARLA, DIEGO, ELENA, FER, GABO, HUGO];

export const ACCOUNT_PROFILES = {
    moderator: { username: 'moderadora_demo', fullName: 'Moderadora Demo' },
    reporter: { username: 'ana_demo', fullName: 'Ana Demo' },
    author: { username: 'bruno_demo', fullName: 'Bruno Demo' },
} as const;

const SUNSET = demoId(101);
const FOLLOWERS = demoId(102);
const GROUP = demoId(103);
const COFFEE = demoId(104);
const EASY_MONEY = demoId(105);
const POTTERY = demoId(106);
const GIVEAWAY = demoId(107);
const BEACH = demoId(108);

export const POSTS: DemoPost[] = [
    {
        id: SUNSET,
        authorId: CARLA.id,
        description: 'Atardecer en Ensenada, no hay filtro que le gane 🌅',
    },
    {
        id: FOLLOWERS,
        authorId: DIEGO.id,
        description:
            'Compra 10,000 seguidores por $99, link en mi perfil!!! 🚀🚀',
        hidden: true,
    },
    {
        id: GROUP,
        authorId: ELENA.id,
        description:
            'Nadie te quiere en el grupo, mejor sal de una vez y no regreses',
        hidden: true,
    },
    {
        id: COFFEE,
        authorId: FER.id,
        description: 'Encontré mi nuevo café favorito ☕ ¿quién se apunta?',
    },
    {
        id: EASY_MONEY,
        authorId: GABO.id,
        description:
            'Gana $5,000 al día desde casa. Solo mándame tus datos bancarios por DM',
    },
    {
        id: POTTERY,
        authorId: HUGO.id,
        description: 'Primera clase de cerámica, salió chueca pero es mía',
    },
    {
        id: GIVEAWAY,
        authorId: DIEGO.id,
        description:
            'SORTEO: comparte esta foto y gana un iPhone. Paga solo el envío 📦',
    },
    {
        id: BEACH,
        authorId: HUGO.id,
        description: 'Fin de semana en la playa con todo el equipo',
    },
];

const post = (id: string): Target => ({ type: 'post', id });
const profile = (id: string): Target => ({ type: 'profile', id });

export const HISTORY: HistoryReport[] = [
    {
        id: demoId(201),
        reporterId: CARLA.id,
        target: post(FOLLOWERS),
        reason: 'spam',
        daysAgo: 45,
        outcome: {
            action: 'warn',
            notes: 'Primera vez que vende seguidores. Se le advierte.',
        },
    },
    {
        id: demoId(202),
        reporterId: FER.id,
        target: post(GROUP),
        reason: 'bullying',
        details: 'Lo publicó para correr a una compañera del grupo',
        daysAgo: 38,
        outcome: {
            action: 'hide_content',
            notes: 'Mensaje dirigido a una persona del grupo.',
        },
    },
    {
        id: demoId(203),
        reporterId: ELENA.id,
        target: post(POTTERY),
        reason: 'explicit content',
        daysAgo: 31,
        outcome: {
            action: 'dismiss',
            notes: 'Es una foto de cerámica, no hay contenido explícito.',
        },
    },
    {
        id: demoId(204),
        reporterId: FER.id,
        target: post(FOLLOWERS),
        reason: 'spam',
        daysAgo: 27,
        outcome: {
            action: 'hide_content',
            notes: 'Sigue vendiendo seguidores después de la advertencia.',
        },
    },
    {
        id: demoId(205),
        reporterId: DIEGO.id,
        target: profile(GABO.id),
        reason: 'false account',
        daysAgo: 22,
        outcome: {
            action: 'dismiss',
            notes: 'La cuenta es real; no hay suplantación.',
        },
    },
    {
        id: demoId(206),
        reporterId: CARLA.id,
        target: post(EASY_MONEY),
        reason: 'scam',
        details: 'Pide datos bancarios a cambio de dinero fácil',
        daysAgo: 15,
        outcome: {
            action: 'ban',
            notes: 'Fraude: pide datos bancarios a otros usuarios.',
        },
    },
    {
        id: demoId(207),
        reporterId: GABO.id,
        target: post(COFFEE),
        reason: 'spam',
        daysAgo: 9,
        outcome: {
            action: 'dismiss',
            notes: 'Publicación normal; el reporte no tiene fundamento.',
        },
    },
    {
        id: demoId(208),
        reporterId: HUGO.id,
        target: post(SUNSET),
        reason: 'hate speech',
        daysAgo: 6,
        outcome: {
            action: 'dismiss',
            notes: 'No hay discurso de odio en la publicación.',
        },
    },
    {
        id: demoId(209),
        reporterId: CARLA.id,
        target: profile(ELENA.id),
        reason: 'bullying',
        details: 'Sigue mandando mensajes para que me salga del grupo',
        daysAgo: 2,
        outcome: {
            action: 'suspend',
            days: 7,
            notes: 'Acoso repetido después de que se ocultó su publicación.',
        },
    },
    {
        id: demoId(210),
        reporterId: ELENA.id,
        target: post(FOLLOWERS),
        reason: 'spam',
        daysAgo: 1,
        outcome: {
            action: 'dismiss',
            notes: 'La publicación ya está oculta.',
        },
    },
];

export const PENDING: PendingReport[] = [
    {
        id: demoId(301),
        reporterId: FER.id,
        target: post(GIVEAWAY),
        reason: 'scam',
        details: 'El sorteo pide pagar el envío por adelantado',
        hoursAgo: 3,
    },
    {
        id: demoId(302),
        reporterId: CARLA.id,
        target: post(BEACH),
        reason: 'explicit content',
        hoursAgo: 20,
    },
    {
        id: demoId(303),
        reporterId: ELENA.id,
        target: profile(HUGO.id),
        reason: 'false account',
        hoursAgo: 5,
    },
];

export const LIVE_CASE = {
    description:
        'Ana, deja de publicar, nadie quiere ver tus fotos. Das pena 🤮',
    reason: 'hate speech' as Reason,
    details: 'Me insultó en su post y no es la primera vez',
};
