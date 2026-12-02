-- Up Migration

CREATE TYPE public.report_target AS ENUM ('post', 'fragment', 'comment', 'message', 'profile');
CREATE TYPE public.report_reason AS ENUM ('spam', 'scam', 'false_account', 'bullying', 'hate_speech', 'explicit_content');
CREATE TYPE public.report_status AS ENUM ('pending', 'in_review', 'resolved', 'dismissed');

CREATE TABLE public.reports (
    report_id     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    reporter_id   uuid REFERENCES public.users (user_id) ON DELETE SET NULL,
    target_type   public.report_target NOT NULL,
    target_id     uuid NOT NULL,
    reason        public.report_reason NOT NULL,
    details       text CHECK (char_length(details) <= 500),
    status        public.report_status NOT NULL DEFAULT 'pending',
    assigned_to   uuid REFERENCES public.users (user_id) ON DELETE SET NULL,
    evidence_path text,
    created_at    timestamptz NOT NULL DEFAULT now(),
    resolved_at   timestamptz,
    CONSTRAINT reports_unique_per_reporter UNIQUE (reporter_id, target_type, target_id),
    CONSTRAINT reports_no_self_report CHECK (target_type <> 'profile' OR target_id <> reporter_id),
    CONSTRAINT reports_resolved_at CHECK ((status IN ('resolved', 'dismissed')) = (resolved_at IS NOT NULL))
);

CREATE INDEX reports_queue_idx ON public.reports (status, created_at);
CREATE INDEX reports_target_idx ON public.reports (target_type, target_id);

-- El usuario solo crea y consulta sus reportes; no ve quién los revisa ni la evidencia.
REVOKE ALL ON public.reports FROM PUBLIC, anon, authenticated;
GRANT INSERT (reporter_id, target_type, target_id, reason, details) ON public.reports TO authenticated;
GRANT SELECT (report_id, target_type, target_id, reason, details, status, created_at, resolved_at)
    ON public.reports TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.reports TO app_system;

ALTER TABLE public.reports ENABLE ROW LEVEL SECURITY;

CREATE POLICY reports_insert_own ON public.reports
    FOR INSERT TO authenticated
    WITH CHECK (reporter_id = auth.uid());

CREATE POLICY reports_read_own ON public.reports
    FOR SELECT TO authenticated
    USING (reporter_id = auth.uid());

CREATE POLICY reports_system ON public.reports
    TO app_system
    USING (true)
    WITH CHECK (true);

-- Down Migration

DROP TABLE public.reports;
DROP TYPE public.report_status;
DROP TYPE public.report_reason;
DROP TYPE public.report_target;
