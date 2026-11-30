-- ============================================================
-- Attendance Sheet App — Supabase PostgreSQL Schema
-- ⚠️  SAFE VERSION — NO DROP TABLE COMMANDS
-- ============================================================
--
-- HOW TO USE:
--   Run this ONLY when setting up a BRAND NEW empty database.
--   NEVER run this on a live database that already has data.
--
-- All tables use "CREATE TABLE IF NOT EXISTS" so running this
-- on an existing database is SAFE — it will NOT delete any data.
-- ============================================================

-- ⛔ DROP STATEMENTS PERMANENTLY REMOVED — DO NOT ADD THEM BACK ⛔
-- Reason: Running DROP TABLE deletes ALL employee records and
-- attendance history permanently with no way to recover.

-- 1. Employees Table
CREATE TABLE IF NOT EXISTS employees (
  "id"              TEXT PRIMARY KEY,
  "name"            TEXT NOT NULL,
  "role"            TEXT DEFAULT 'Staff',
  "status"          TEXT DEFAULT 'OUT',
  "pin"             TEXT NOT NULL DEFAULT '1234',
  "token"           TEXT UNIQUE NOT NULL,
  "isArchived"      BOOLEAN DEFAULT FALSE,
  "dateCreated"     TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  "tokenCreatedAt"  TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  "linkExpireCount" INTEGER DEFAULT 0,
  "minusScore"      INTEGER DEFAULT 0
);

-- Safe column additions for existing databases (run these in Supabase SQL Editor)
ALTER TABLE employees ADD COLUMN IF NOT EXISTS "isArchived" BOOLEAN DEFAULT FALSE;
ALTER TABLE employees ADD COLUMN IF NOT EXISTS "tokenCreatedAt" TIMESTAMP WITH TIME ZONE DEFAULT NOW();
ALTER TABLE employees ADD COLUMN IF NOT EXISTS "linkExpireCount" INTEGER DEFAULT 0;
ALTER TABLE employees ADD COLUMN IF NOT EXISTS "minusScore" INTEGER DEFAULT 0;

-- Drop old status constraint if it exists (allows DELETED status for soft-delete)
ALTER TABLE employees DROP CONSTRAINT IF EXISTS employees_status_check;
ALTER TABLE employees DROP CONSTRAINT IF EXISTS "employees_status_check";

-- 2. Settings Table (single-row config)
CREATE TABLE IF NOT EXISTS settings (
  "id"                     TEXT PRIMARY KEY DEFAULT 'default',
  "adminPasscode"          TEXT DEFAULT '1280',
  "officeName"             TEXT DEFAULT 'My Office',
  "adminToken"             TEXT,
  "dutyTiming"             TEXT DEFAULT '21:00',
  "dutyGraceMinutes"       INTEGER DEFAULT 0,
  "lateDeductionThreshold" INTEGER DEFAULT 4
);

ALTER TABLE settings ADD COLUMN IF NOT EXISTS "dutyTiming" TEXT DEFAULT '21:00';
ALTER TABLE settings ADD COLUMN IF NOT EXISTS "dutyGraceMinutes" INTEGER DEFAULT 0;
ALTER TABLE settings ADD COLUMN IF NOT EXISTS "lateDeductionThreshold" INTEGER DEFAULT 4;

-- 3. Attendance Table
CREATE TABLE IF NOT EXISTS attendance (
  "id"               TEXT PRIMARY KEY,
  "employeeId"       TEXT NOT NULL,
  "employeeName"     TEXT NOT NULL,
  "role"             TEXT NOT NULL,
  "date"             TEXT NOT NULL,
  "clockInTime"      TIMESTAMP WITH TIME ZONE NOT NULL,
  "clockOutTime"     TIMESTAMP WITH TIME ZONE,
  "clockInLocation"  JSONB,
  "clockOutLocation" JSONB,
  "duration"         INTEGER,
  "performanceNotes" TEXT,
  "receivedAmount"   NUMERIC DEFAULT 0,
  "expenseAmount"    NUMERIC DEFAULT 0,
  "moneySpent"       NUMERIC DEFAULT 0,
  "image"            TEXT,
  "isLate"           BOOLEAN DEFAULT FALSE,
  "lateMinutes"      INTEGER DEFAULT 0
);

ALTER TABLE attendance ADD COLUMN IF NOT EXISTS "isLate" BOOLEAN DEFAULT FALSE;
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS "lateMinutes" INTEGER DEFAULT 0;

-- 4. Work Records Table (monthly daily entries per employee)
CREATE TABLE IF NOT EXISTS work_records (
  "id"               TEXT PRIMARY KEY,
  "employeeId"       TEXT NOT NULL,
  "employeeName"     TEXT NOT NULL,
  "month"            TEXT NOT NULL,
  "date"             TEXT NOT NULL,
  "siteName"         TEXT DEFAULT '',
  "vendorName"       TEXT DEFAULT '',
  "vendorContact"    TEXT DEFAULT '',
  "performedWork"    TEXT NOT NULL,
  "receivedAmount"   NUMERIC DEFAULT 0,
  "expenseAmount"    NUMERIC DEFAULT 0,
  "paymentIssuance"  NUMERIC,
  "balancePayment"   TEXT,
  "materialIssuance" TEXT,
  "materialConsumed" TEXT DEFAULT '',
  "materialBalance"  TEXT,
  "otherRemarks"     TEXT,
  "status"           TEXT DEFAULT '',
  "createdAt"        TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Safe additive columns for Team/Site Overview Sheet fields on existing work_records table
ALTER TABLE work_records ADD COLUMN IF NOT EXISTS "siteName" TEXT DEFAULT '';
ALTER TABLE work_records ADD COLUMN IF NOT EXISTS "vendorName" TEXT DEFAULT '';
ALTER TABLE work_records ADD COLUMN IF NOT EXISTS "vendorContact" TEXT DEFAULT '';
ALTER TABLE work_records ADD COLUMN IF NOT EXISTS "materialConsumed" TEXT DEFAULT '';
ALTER TABLE work_records ADD COLUMN IF NOT EXISTS "status" TEXT DEFAULT '';

-- 5. Work Profiles Table (one per employee per month)
CREATE TABLE IF NOT EXISTS work_profiles (
  "employeeId" TEXT NOT NULL,
  "month"      TEXT NOT NULL,
  "fatherName" TEXT,
  PRIMARY KEY ("employeeId", "month")
);

-- 6. Form Submissions Table (employee documents like CNIC, CV, etc.)
CREATE TABLE IF NOT EXISTS form_submissions (
  "id"               TEXT PRIMARY KEY,
  "employeeId"       TEXT NOT NULL,
  "employeeName"     TEXT NOT NULL,
  "formType"         TEXT NOT NULL,
  "formData"         JSONB NOT NULL,
  "submittedAt"      TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- 7. Employee Evaluations Table
CREATE TABLE IF NOT EXISTS employee_evaluations (
  "id"               TEXT PRIMARY KEY,
  "employeeId"       TEXT NOT NULL,
  "employeeName"     TEXT NOT NULL,
  "month"            TEXT NOT NULL,
  "score"            INTEGER NOT NULL CHECK (score >= 0 AND score <= 100),
  "remarks"          TEXT,
  "createdAt"        TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- 8. Comments Table
CREATE TABLE IF NOT EXISTS comments (
  "id"           TEXT PRIMARY KEY,
  "employeeId"   TEXT NOT NULL,
  "employeeName" TEXT NOT NULL,
  "sender"       TEXT NOT NULL,
  "senderName"   TEXT NOT NULL,
  "message"      TEXT NOT NULL,
  "createdAt"    TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  "isRead"       BOOLEAN DEFAULT TRUE
);
ALTER TABLE comments ADD COLUMN IF NOT EXISTS "isRead" BOOLEAN DEFAULT TRUE;

-- 9. Accounts PDFs Table (Salary Sheet Verification)
CREATE TABLE IF NOT EXISTS accounts_pdfs (
  "id"               TEXT PRIMARY KEY,
  "salaryMonth"      TEXT UNIQUE NOT NULL,
  "fileName"         TEXT NOT NULL,
  "fileSize"         INTEGER,
  "pdfData"          TEXT,
  "uploadedBy"       TEXT DEFAULT 'Admin',
  "uploadedAt"       TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  "processingStatus" TEXT DEFAULT 'PROCESSED',
  "extractedData"    JSONB DEFAULT '[]'::jsonb,
  "summary"          JSONB DEFAULT '{}'::jsonb,
  "manualMappings"   JSONB DEFAULT '{}'::jsonb,
  "auditLog"         JSONB DEFAULT '[]'::jsonb
);

-- ── Indexes for fast lookups (IF NOT EXISTS prevents duplicate errors) ─
CREATE INDEX IF NOT EXISTS idx_attendance_employee_id   ON attendance("employeeId");
CREATE INDEX IF NOT EXISTS idx_attendance_employee_name ON attendance("employeeName");
CREATE INDEX IF NOT EXISTS idx_attendance_date          ON attendance("date");
CREATE INDEX IF NOT EXISTS idx_work_records_employee_id   ON work_records("employeeId");
CREATE INDEX IF NOT EXISTS idx_work_records_employee_name ON work_records("employeeName");
CREATE INDEX IF NOT EXISTS idx_work_records_month         ON work_records("month");
CREATE INDEX IF NOT EXISTS idx_work_records_date          ON work_records("date");
CREATE INDEX IF NOT EXISTS idx_employees_token          ON employees("token");
CREATE INDEX IF NOT EXISTS idx_form_submissions_employee_id ON form_submissions("employeeId");
CREATE INDEX IF NOT EXISTS idx_form_submissions_type    ON form_submissions("formType");
CREATE INDEX IF NOT EXISTS idx_comments_employee_id     ON comments("employeeId");
CREATE INDEX IF NOT EXISTS idx_accounts_pdfs_month      ON accounts_pdfs("salaryMonth");

-- 10. Bills Table (Expense submission and multi-step verification)
CREATE SEQUENCE IF NOT EXISTS bills_seq START WITH 1 INCREMENT BY 1;

CREATE TABLE IF NOT EXISTS bills (
  "id"                    TEXT PRIMARY KEY,
  "billNumber"            TEXT UNIQUE NOT NULL DEFAULT ('BILL-' || LPAD(nextval('bills_seq')::TEXT, 6, '0')),
  "employeeId"            TEXT NOT NULL,
  "employeeName"          TEXT NOT NULL,
  "siteName"              TEXT NOT NULL,
  "billDate"              TEXT NOT NULL,
  "submittedAt"           TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  "transportationExpense" NUMERIC DEFAULT 0 CHECK ("transportationExpense" >= 0),
  "materialExpense"       NUMERIC DEFAULT 0 CHECK ("materialExpense" >= 0),
  "labourExpense"         NUMERIC DEFAULT 0 CHECK ("labourExpense" >= 0),
  "accommodationExpense"  NUMERIC DEFAULT 0 CHECK ("accommodationExpense" >= 0),
  "otherExpense"          NUMERIC DEFAULT 0 CHECK ("otherExpense" >= 0),
  "totalClaimedAmount"    NUMERIC NOT NULL DEFAULT 0 CHECK ("totalClaimedAmount" >= 0),
  "description"           TEXT,
  "attachments"           JSONB DEFAULT '[]'::jsonb,
  "status"                TEXT NOT NULL DEFAULT 'SUBMITTED' CHECK ("status" IN ('SUBMITTED', 'PENDING_VERIFICATION', 'PARTIALLY_VERIFIED', 'VERIFIED', 'PARTIALLY_APPROVED', 'APPROVED', 'REJECTED')),
  "categories"            JSONB DEFAULT '{}'::jsonb,
  "totalVerifiedAmount"   NUMERIC DEFAULT NULL,
  "totalApprovedAmount"   NUMERIC DEFAULT NULL,
  "verifiedAmount"        NUMERIC CHECK ("verifiedAmount" IS NULL OR "verifiedAmount" >= 0),
  "verifiedBy"            TEXT,
  "verifiedAt"            TIMESTAMP WITH TIME ZONE,
  "verificationComment"   TEXT,
  "approvedAmount"        NUMERIC CHECK ("approvedAmount" IS NULL OR "approvedAmount" >= 0),
  "approvedBy"            TEXT,
  "approvedAt"            TIMESTAMP WITH TIME ZONE,
  "approvalComment"       TEXT,
  "rejectedBy"            TEXT,
  "rejectedAt"            TIMESTAMP WITH TIME ZONE,
  "rejectionReason"       TEXT,
  "auditLog"              JSONB DEFAULT '[]'::jsonb,
  "createdAt"             TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  "updatedAt"             TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Additive migrations for existing bills table
ALTER TABLE bills ADD COLUMN IF NOT EXISTS "categories" JSONB DEFAULT '{}'::jsonb;
ALTER TABLE bills ADD COLUMN IF NOT EXISTS "totalVerifiedAmount" NUMERIC DEFAULT NULL;
ALTER TABLE bills ADD COLUMN IF NOT EXISTS "totalApprovedAmount" NUMERIC DEFAULT NULL;
ALTER TABLE bills ADD COLUMN IF NOT EXISTS "externalTicketId" INTEGER DEFAULT NULL;
ALTER TABLE bills ADD COLUMN IF NOT EXISTS "externalTicketSerialNo" TEXT DEFAULT NULL;
ALTER TABLE bills ADD COLUMN IF NOT EXISTS "externalJobMetadataId" INTEGER DEFAULT NULL;
ALTER TABLE bills ADD COLUMN IF NOT EXISTS "clientName" TEXT DEFAULT NULL;
ALTER TABLE bills ADD COLUMN IF NOT EXISTS "workNature" TEXT DEFAULT NULL;
ALTER TABLE bills ADD COLUMN IF NOT EXISTS "ticketSubject" TEXT DEFAULT NULL;
ALTER TABLE bills ADD COLUMN IF NOT EXISTS "ticketSelectionMode" TEXT DEFAULT 'NONE';
ALTER TABLE bills ADD COLUMN IF NOT EXISTS "externalExpenseId" INTEGER DEFAULT NULL;
ALTER TABLE bills ADD COLUMN IF NOT EXISTS "integrationSyncStatus" TEXT DEFAULT 'NOT_APPLICABLE';
ALTER TABLE bills ADD COLUMN IF NOT EXISTS "integrationSyncedAt" TIMESTAMP WITH TIME ZONE DEFAULT NULL;
ALTER TABLE bills ADD COLUMN IF NOT EXISTS "integrationSyncError" TEXT DEFAULT NULL;
ALTER TABLE bills DROP CONSTRAINT IF EXISTS bills_status_check;
ALTER TABLE bills ADD CONSTRAINT bills_status_check CHECK ("status" IN ('SUBMITTED', 'PENDING_VERIFICATION', 'PARTIALLY_VERIFIED', 'VERIFIED', 'PARTIALLY_APPROVED', 'APPROVED', 'REJECTED'));

CREATE INDEX IF NOT EXISTS idx_bills_employee_id ON bills("employeeId");
CREATE INDEX IF NOT EXISTS idx_bills_bill_number ON bills("billNumber");
CREATE INDEX IF NOT EXISTS idx_bills_status      ON bills("status");
CREATE INDEX IF NOT EXISTS idx_bills_date        ON bills("billDate");
CREATE INDEX IF NOT EXISTS idx_bills_external_ticket_serial  ON bills("externalTicketSerialNo");
CREATE INDEX IF NOT EXISTS idx_bills_integration_sync_status ON bills("integrationSyncStatus");

-- ── Row Level Security (RLS) ─────────────────────────────
ALTER TABLE employees            ENABLE ROW LEVEL SECURITY;
ALTER TABLE settings             ENABLE ROW LEVEL SECURITY;
ALTER TABLE attendance           ENABLE ROW LEVEL SECURITY;
ALTER TABLE work_records         ENABLE ROW LEVEL SECURITY;
ALTER TABLE work_profiles        ENABLE ROW LEVEL SECURITY;
ALTER TABLE form_submissions     ENABLE ROW LEVEL SECURITY;
ALTER TABLE employee_evaluations ENABLE ROW LEVEL SECURITY;
ALTER TABLE comments             ENABLE ROW LEVEL SECURITY;
ALTER TABLE accounts_pdfs        ENABLE ROW LEVEL SECURITY;
ALTER TABLE bills                ENABLE ROW LEVEL SECURITY;

-- Policies (DO NOTHING if they already exist — avoids errors on re-run)
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename='employees' AND policyname='Allow all access for employees') THEN
    CREATE POLICY "Allow all access for employees" ON employees FOR ALL USING (true) WITH CHECK (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename='settings' AND policyname='Allow all access for settings') THEN
    CREATE POLICY "Allow all access for settings" ON settings FOR ALL USING (true) WITH CHECK (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename='attendance' AND policyname='Allow all access for attendance') THEN
    CREATE POLICY "Allow all access for attendance" ON attendance FOR ALL USING (true) WITH CHECK (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename='work_records' AND policyname='Allow all access for work_records') THEN
    CREATE POLICY "Allow all access for work_records" ON work_records FOR ALL USING (true) WITH CHECK (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename='work_profiles' AND policyname='Allow all access for work_profiles') THEN
    CREATE POLICY "Allow all access for work_profiles" ON work_profiles FOR ALL USING (true) WITH CHECK (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename='form_submissions' AND policyname='Allow all access for form_submissions') THEN
    CREATE POLICY "Allow all access for form_submissions" ON form_submissions FOR ALL USING (true) WITH CHECK (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename='employee_evaluations' AND policyname='Allow all access for employee_evaluations') THEN
    CREATE POLICY "Allow all access for employee_evaluations" ON employee_evaluations FOR ALL USING (true) WITH CHECK (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename='comments' AND policyname='Allow all access for comments') THEN
    CREATE POLICY "Allow all access for comments" ON comments FOR ALL USING (true) WITH CHECK (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename='accounts_pdfs' AND policyname='Allow all access for accounts_pdfs') THEN
    CREATE POLICY "Allow all access for accounts_pdfs" ON accounts_pdfs FOR ALL USING (true) WITH CHECK (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename='bills' AND policyname='Allow all access for bills') THEN
    CREATE POLICY "Allow all access for bills" ON bills FOR ALL USING (true) WITH CHECK (true);
  END IF;
END $$;

-- ── Seed default settings row (safe — does nothing if row exists) ─────
INSERT INTO settings ("id", "adminPasscode", "officeName")
VALUES ('default', '1280', 'My Office')
ON CONFLICT ("id") DO NOTHING;