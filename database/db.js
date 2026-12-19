const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');
const zlib = require('zlib');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { BUDDY_CONVERSATIONAL_QUESTIONS } = require('../utils/buddyQuestions');
let vercelBlob = null;
try {
  vercelBlob = require('@vercel/blob');
} catch (e) {
  vercelBlob = null;
}
let PgPool = null;
try {
  ({ Pool: PgPool } = require('pg'));
} catch (e) {
  PgPool = null;
}

function normalizeCanonicalEmail(rawEmail) {
  const clean = String(rawEmail || '').toLowerCase().trim();
  const atIdx = clean.indexOf('@');
  if (atIdx <= 0) return clean;
  const local = clean.slice(0, atIdx);
  let domain = clean.slice(atIdx + 1);
  if (domain === 'googlemail.com') domain = 'gmail.com';
  if (domain === 'gmail.com') {
    return `${local.replace(/\./g, '')}@gmail.com`;
  }
  return `${local}@${domain}`;
}

const isVercel = process.env.VERCEL === '1' || process.env.VERCEL === 'true' || !!process.env.AWS_LAMBDA_FUNCTION_NAME;
const sourceDbPath = path.join(__dirname, 'aviora.db');
const customDbPath = (process.env.DB_PATH || process.env.AVIORA_DB_PATH || '').trim();
const customDataDir = (process.env.DATA_DIR || process.env.AVIORA_DATA_DIR || '').trim();

let dbPath;
if (customDbPath) {
  dbPath = path.resolve(customDbPath);
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
} else if (customDataDir) {
  const dir = path.resolve(customDataDir);
  fs.mkdirSync(dir, { recursive: true });
  dbPath = path.join(dir, 'aviora.db');
} else {
  const targetDbDir = isVercel ? '/tmp' : __dirname;
  dbPath = path.join(targetDbDir, 'aviora.db');
}

if (!fs.existsSync(dbPath) && fs.existsSync(sourceDbPath) && path.resolve(dbPath) !== path.resolve(sourceDbPath)) {
  try {
    fs.copyFileSync(sourceDbPath, dbPath);
  } catch (e) {
    console.warn('Could not copy initial aviora.db, will initialize new DB:', e);
  }
}

function openSqliteHandle(targetFile) {
  const handle = new Database(targetFile);
  handle.pragma('foreign_keys = ON');
  if (!isVercel) {
    handle.pragma('journal_mode = WAL');
  }
  return handle;
}

let _db = openSqliteHandle(dbPath);
const db = new Proxy({}, {
  get(_, prop) {
    if (prop === '__raw') return _db;
    const val = _db[prop];
    return typeof val === 'function' ? val.bind(_db) : val;
  },
  set(_, prop, value) {
    _db[prop] = value;
    return true;
  }
});

function initSchema() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT UNIQUE NOT NULL,
      canonical_email TEXT,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('student', 'teacher', 'tutor', 'tutor_applicant', 'admin')),
      phone TEXT,
      avatar_url TEXT,
      country TEXT DEFAULT 'United States',
      wallet_balance REAL DEFAULT 0.00,
      wallet_tutor_id INTEGER REFERENCES users(id),
      trial_used INTEGER DEFAULT 0,
      trial_used_at DATETIME,
      token_version INTEGER DEFAULT 1,
      last_login_at DATETIME,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      status TEXT DEFAULT 'active' CHECK(status IN ('active', 'inactive', 'suspended')),
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS user_avatars (
      user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      mime_type TEXT NOT NULL DEFAULT 'image/jpeg',
      image_data TEXT NOT NULL,
      file_size INTEGER DEFAULT 0,
      version_tag TEXT,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS student_profiles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER UNIQUE NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      grade_level TEXT,
      school TEXT,
      learning_goals TEXT,
      target_subjects TEXT,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS teacher_applications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER UNIQUE NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      headline TEXT,
      highest_degree TEXT,
      institution TEXT,
      graduation_year INTEGER,
      years_experience INTEGER,
      subjects TEXT,
      grade_levels TEXT,
      hourly_rate REAL NOT NULL DEFAULT 40.0,
      rate_currency TEXT DEFAULT 'USD',
      bio TEXT,
      teaching_philosophy TEXT,
      credentials_file TEXT,
      credentials_filename TEXT,
      resume_file TEXT,
      resume_filename TEXT,
      diploma_file TEXT,
      diploma_filename TEXT,
      intro_video_file TEXT,
      intro_video_filename TEXT,
      intro_video_duration INTEGER,
      interview_status TEXT DEFAULT 'pending' CHECK(interview_status IN ('pending', 'scheduled', 'completed', 'waived')),
      interview_scheduled_at DATETIME,
      interview_scheduled_iso TEXT,
      interview_notes TEXT,
      interview_room_status TEXT DEFAULT 'closed',
      interview_room_started_at DATETIME,
      interview_reminder_24h_sent_at DATETIME,
      interview_reminder_1h_sent_at DATETIME,
      availability_schedule TEXT,
      status TEXT DEFAULT 'pending' CHECK(status IN ('pending', 'pending_review', 'under_review', 'under_verification', 'approved', 'rejected')),
      admin_notes TEXT,
      reviewed_by INTEGER REFERENCES users(id),
      reviewed_at DATETIME,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS tutor_profiles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER UNIQUE NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      application_id INTEGER REFERENCES teacher_applications(id),
      headline TEXT,
      bio TEXT,
      highest_degree TEXT,
      institution TEXT,
      years_experience INTEGER,
      subjects TEXT,
      grade_levels TEXT,
      hourly_rate REAL NOT NULL,
      rate_currency TEXT DEFAULT 'USD',
      rating REAL DEFAULT 5.0,
      reviews_count INTEGER DEFAULT 0,
      total_sessions INTEGER DEFAULT 0,
      availability_schedule TEXT,
      is_featured INTEGER DEFAULT 0,
      is_active INTEGER DEFAULT 1,
      country TEXT DEFAULT 'United States',
      timezone TEXT DEFAULT 'America/New_York',
      avatar_url TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS tutoring_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      tutor_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      subject TEXT NOT NULL,
      grade_level TEXT,
      requested_date TEXT NOT NULL,
      requested_time TEXT NOT NULL,
      duration_hours REAL DEFAULT 1.0,
      hourly_rate REAL NOT NULL,
      total_amount REAL NOT NULL,
      status TEXT DEFAULT 'pending' CHECK(status IN ('pending', 'accepted', 'declined', 'completed', 'cancelled')),
      notes TEXT,
      tutor_response_note TEXT,
      google_meet_link TEXT,
      google_meet_sent_at DATETIME,
      class_outcome TEXT,
      room_status TEXT DEFAULT 'closed',
      room_started_at DATETIME,
      lesson_summary TEXT,
      summary_sent_at DATETIME,
      tutor_date TEXT,
      tutor_time TEXT,
      tutor_timezone TEXT,
      student_timezone TEXT,
      cancelled_by INTEGER REFERENCES users(id),
      cancellation_reason TEXT,
      cancelled_at DATETIME,
      subscription_id INTEGER REFERENCES student_subscriptions(id) ON DELETE SET NULL,
      rescheduled_at DATETIME,
      rescheduled_by INTEGER REFERENCES users(id),
      reschedule_count INTEGER DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS reviews (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      request_id INTEGER REFERENCES tutoring_requests(id),
      student_id INTEGER NOT NULL REFERENCES users(id),
      tutor_id INTEGER NOT NULL REFERENCES users(id),
      rating INTEGER NOT NULL CHECK(rating BETWEEN 1 AND 5),
      comment TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      type TEXT DEFAULT 'info',
      is_read INTEGER DEFAULT 0,
      in_app_visible INTEGER DEFAULT 1,
      link TEXT,
      email_sent INTEGER DEFAULT 0,
      email_recipient TEXT,
      email_sent_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      email_provider TEXT DEFAULT 'none',
      email_subject TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS email_notifications_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      notification_id INTEGER REFERENCES notifications(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      recipient_email TEXT NOT NULL,
      recipient_name TEXT,
      subject TEXT NOT NULL,
      message TEXT NOT NULL,
      html_content TEXT,
      type TEXT DEFAULT 'info',
      link TEXT,
      dedup_key TEXT,
      attempts INTEGER DEFAULT 0,
      last_error TEXT,
      api_provider TEXT DEFAULT 'none',
      delivery_status TEXT DEFAULT 'queued',
      delivered_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS user_preferences (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER UNIQUE NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      theme TEXT DEFAULT 'light',
      language TEXT DEFAULT 'en-US',
      font_size TEXT DEFAULT 'normal',
      timezone TEXT DEFAULT 'America/New_York',
      country TEXT DEFAULT 'United States',
      notif_website INTEGER DEFAULT 1,
      notif_gmail INTEGER DEFAULT 1,
      notif_security_emails INTEGER DEFAULT 1,
      notif_announcements INTEGER DEFAULT 1,
      notif_transactions INTEGER DEFAULT 1,
      notif_lessons INTEGER DEFAULT 1,
      notif_calendar INTEGER DEFAULT 1,
      notif_messages INTEGER DEFAULT 1,
      notif_reports INTEGER DEFAULT 0,
      linked_gmail TEXT,
      tutor_signup_profile TEXT,
      registration_immutable TEXT,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS student_subscriptions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      plan_name TEXT NOT NULL,
      plan_key TEXT,
      lessons_total INTEGER NOT NULL,
      lessons_remaining INTEGER NOT NULL,
      price_paid REAL NOT NULL,
      purchase_date DATETIME,
      expires_at DATETIME,
      status TEXT DEFAULT 'pending_approval' CHECK(status IN ('pending_approval', 'pending', 'active', 'rejected', 'expired', 'exhausted', 'cancelled', 'overdue')),
      is_trial INTEGER DEFAULT 0,
      duration_days INTEGER DEFAULT 30,
      voucher_code TEXT,
      discount_percent REAL DEFAULT 0,
      discount_amount REAL DEFAULT 0,
      original_price REAL,
      invoice_id INTEGER,
      payment_id INTEGER,
      approved_by INTEGER REFERENCES users(id),
      approved_at DATETIME,
      rejected_by INTEGER REFERENCES users(id),
      rejected_at DATETIME,
      admin_notes TEXT,
      expired_at DATETIME,
      cancelled_by INTEGER,
      cancellation_reason TEXT,
      cancelled_at DATETIME,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sender_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      receiver_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      sender_name TEXT,
      sender_email TEXT,
      subject TEXT,
      content TEXT NOT NULL,
      status TEXT DEFAULT 'sent' CHECK(status IN ('sent', 'delivered', 'seen')),
      delivered_at DATETIME,
      read_at DATETIME,
      is_read INTEGER DEFAULT 0,
      is_edited INTEGER DEFAULT 0,
      edited_at DATETIME,
      attachment_url TEXT,
      attachment_name TEXT,
      attachment_type TEXT,
      attachment_size TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS contact_notes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      author_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      contact_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      note TEXT NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS virtual_room_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      request_id INTEGER NOT NULL REFERENCES tutoring_requests(id) ON DELETE CASCADE,
      sender_id INTEGER NOT NULL REFERENCES users(id),
      sender_name TEXT NOT NULL,
      sender_role TEXT NOT NULL,
      message TEXT NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS interview_room_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      application_id INTEGER NOT NULL REFERENCES teacher_applications(id) ON DELETE CASCADE,
      sender_id INTEGER NOT NULL REFERENCES users(id),
      sender_name TEXT NOT NULL,
      sender_role TEXT NOT NULL,
      message TEXT NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS virtual_room_signals (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      room_key TEXT NOT NULL,
      from_user_id INTEGER NOT NULL,
      signal_json TEXT NOT NULL,
      ts_ms INTEGER NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_vroom_signals_key_ts ON virtual_room_signals(room_key, ts_ms);

    CREATE TABLE IF NOT EXISTS virtual_room_participants (
      room_key TEXT NOT NULL,
      user_id INTEGER NOT NULL,
      role TEXT,
      name TEXT,
      avatar_url TEXT,
      mic_active INTEGER DEFAULT 1,
      camera_active INTEGER DEFAULT 1,
      is_screen_sharing INTEGER DEFAULT 0,
      screen_track_id TEXT,
      screen_stream_id TEXT,
      is_presentation_pinned INTEGER DEFAULT 0,
      in_call INTEGER DEFAULT 0,
      last_seen_ms INTEGER NOT NULL,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (room_key, user_id)
    );

    CREATE TABLE IF NOT EXISTS buddy_sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_code TEXT UNIQUE NOT NULL,
      session_type TEXT NOT NULL CHECK(session_type IN ('tutor_led', 'peer_study')),
      tutor_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      student1_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
      student2_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      subject TEXT NOT NULL,
      topic TEXT,
      scheduled_date TEXT NOT NULL,
      scheduled_time TEXT NOT NULL,
      scheduled_timezone TEXT,
      duration_minutes INTEGER DEFAULT 30,
      fee_per_student REAL DEFAULT 6.00,
      total_fee REAL DEFAULT 12.00,
      game_state TEXT,
      student1_attended INTEGER DEFAULT 0,
      student2_attended INTEGER DEFAULT 0,
      student1_refunded INTEGER DEFAULT 0,
      student2_refunded INTEGER DEFAULT 0,
      cancelled_by INTEGER REFERENCES users(id),
      cancellation_reason TEXT,
      cancelled_at DATETIME,
      status TEXT DEFAULT 'active' CHECK(status IN ('pending', 'active', 'completed', 'cancelled')),
      room_status TEXT DEFAULT 'open' CHECK(room_status IN ('closed', 'open', 'ended')),
      room_started_at DATETIME,
      admin_generated INTEGER DEFAULT 0,
      expires_at DATETIME,
      code_used_at DATETIME,
      meeting_link TEXT,
      code_sent_at DATETIME,
      admin_reminder_sent_at DATETIME,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS buddy_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id INTEGER NOT NULL REFERENCES buddy_sessions(id) ON DELETE CASCADE,
      sender_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      sender_name TEXT NOT NULL,
      sender_role TEXT NOT NULL,
      message TEXT NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS inquiries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT NOT NULL,
      role TEXT DEFAULT 'Student',
      subject TEXT,
      message TEXT NOT NULL,
      status TEXT DEFAULT 'pending' CHECK(status IN ('pending', 'responded', 'archived')),
      admin_response TEXT,
      responded_at DATETIME,
      responded_by INTEGER REFERENCES users(id),
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS oauth_linked_accounts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      provider TEXT NOT NULL CHECK(provider IN ('google', 'facebook')),
      provider_user_id TEXT,
      email TEXT NOT NULL,
      name TEXT,
      avatar_url TEXT,
      linked_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(provider, email)
    );

    CREATE TABLE IF NOT EXISTS tutor_tasks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tutor_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      student_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      subject TEXT NOT NULL,
      title TEXT NOT NULL,
      description TEXT,
      due_date TEXT,
      activity_link TEXT,
      attachment_url TEXT,
      attachment_name TEXT,
      status TEXT DEFAULT 'assigned' CHECK(status IN ('assigned', 'submitted', 'graded')),
      student_submission TEXT,
      submitted_at DATETIME,
      grade TEXT,
      feedback TEXT,
      graded_at DATETIME,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS tutor_occupied_slots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tutor_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      day_of_week TEXT NOT NULL,
      time_slot TEXT NOT NULL,
      date TEXT,
      reason TEXT DEFAULT 'Occupied / Unavailable',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(tutor_id, date, day_of_week, time_slot)
    );

    CREATE TABLE IF NOT EXISTS student_occupied_slots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      day_of_week TEXT,
      time_slot TEXT NOT NULL,
      date TEXT,
      reason TEXT DEFAULT 'Unavailable / Occupied',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(student_id, date, day_of_week, time_slot)
    );

    CREATE TABLE IF NOT EXISTS tutor_date_notes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tutor_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      date TEXT NOT NULL,
      note TEXT NOT NULL,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(tutor_id, date)
    );

    CREATE TABLE IF NOT EXISTS tutor_date_hours (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tutor_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      date TEXT,
      day_of_week TEXT,
      mode TEXT NOT NULL,
      hours_json TEXT NOT NULL,
      scope TEXT DEFAULT 'date',
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(tutor_id, date, day_of_week)
    );

    CREATE TABLE IF NOT EXISTS tutor_payout_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tutor_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      amount REAL NOT NULL,
      gross_amount REAL DEFAULT 0,
      commission_cut REAL DEFAULT 0,
      status TEXT DEFAULT 'pending' CHECK(status IN ('pending', 'approved', 'disbursed', 'rejected')),
      month_key TEXT,
      notes TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS wallet_support_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      sender_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      sender_role TEXT NOT NULL CHECK(sender_role IN ('student', 'admin')),
      sender_name TEXT NOT NULL,
      reason TEXT NOT NULL DEFAULT 'General Wallet Question',
      message TEXT NOT NULL,
      is_read INTEGER DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS wallet_forfeitures (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      source_type TEXT NOT NULL CHECK(source_type IN ('tutor', 'buddy', 'seed')),
      source_id INTEGER,
      tutor_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      amount REAL NOT NULL,
      refunded_at DATETIME,
      expired_at DATETIME NOT NULL,
      forfeited_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      reason TEXT DEFAULT 'Unused wallet refund expired after 60 days — forfeited to Aviora Education',
      UNIQUE(student_id, source_type, source_id)
    );

    CREATE TABLE IF NOT EXISTS student_tutor_credits (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      tutor_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      balance REAL NOT NULL DEFAULT 0.00,
      refunded_total REAL NOT NULL DEFAULT 0.00,
      spent_total REAL NOT NULL DEFAULT 0.00,
      forfeited_total REAL NOT NULL DEFAULT 0.00,
      expires_at DATETIME,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(student_id, tutor_id)
    );

    CREATE INDEX IF NOT EXISTS idx_student_tutor_credits_student
      ON student_tutor_credits(student_id);

    CREATE TABLE IF NOT EXISTS wallet_transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      tutor_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      request_id INTEGER REFERENCES tutoring_requests(id) ON DELETE SET NULL,
      batch_key TEXT,
      tx_type TEXT NOT NULL CHECK(tx_type IN ('credit', 'debit', 'refund', 'forfeiture', 'adjustment')),
      amount REAL NOT NULL,
      balance_after REAL,
      description TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE INDEX IF NOT EXISTS idx_wallet_transactions_student_tutor
      ON wallet_transactions(student_id, tutor_id);

    CREATE UNIQUE INDEX IF NOT EXISTS idx_wallet_transactions_req_type
      ON wallet_transactions(student_id, request_id, tx_type)
      WHERE request_id IS NOT NULL;

    CREATE TABLE IF NOT EXISTS vouchers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT UNIQUE NOT NULL,
      discount_percent REAL NOT NULL DEFAULT 0,
      description TEXT,
      is_active INTEGER DEFAULT 1,
      max_uses INTEGER,
      used_count INTEGER DEFAULT 0,
      expires_at DATETIME,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS payment_settings (
      id INTEGER PRIMARY KEY CHECK(id = 1),
      paypal_holder_name TEXT NOT NULL DEFAULT 'Stephanie Nicole Debo Manalo',
      paypal_contact TEXT NOT NULL DEFAULT '09945586658',
      paypal_email TEXT NOT NULL DEFAULT 'snmanalo26@gmail.com',
      paypal_business_email TEXT DEFAULT 'snmanalo26@gmail.com',
      gcash_holder_name TEXT NOT NULL DEFAULT 'ST******E N****E M.',
      gcash_number TEXT NOT NULL DEFAULT '09945586658',
      paypal_qr_image TEXT DEFAULT NULL,
      paypal_qr_filename TEXT DEFAULT NULL,
      paypal_qr_mime_type TEXT DEFAULT NULL,
      paypal_qr_updated_at DATETIME,
      paypal_qr_updated_by INTEGER REFERENCES users(id),
      gcash_qr_image TEXT DEFAULT NULL,
      gcash_qr_filename TEXT DEFAULT NULL,
      gcash_qr_mime_type TEXT DEFAULT NULL,
      gcash_qr_updated_at DATETIME,
      gcash_qr_updated_by INTEGER REFERENCES users(id),
      bank_name TEXT DEFAULT '',
      bank_account_name TEXT DEFAULT '',
      bank_account_number TEXT DEFAULT '',
      bank_routing_info TEXT DEFAULT '',
      bank_instructions TEXT DEFAULT '',
      bank_qr_image TEXT DEFAULT NULL,
      bank_qr_filename TEXT DEFAULT NULL,
      bank_qr_mime_type TEXT DEFAULT NULL,
      bank_qr_updated_at DATETIME,
      bank_qr_updated_by INTEGER REFERENCES users(id),
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS invoices (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      invoice_number TEXT UNIQUE NOT NULL,
      student_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      item_type TEXT NOT NULL CHECK(item_type IN ('single_lesson', 'subscription_package', 'trial_lesson', 'buddy_session')),
      title TEXT NOT NULL,
      description TEXT,
      currency_code TEXT NOT NULL DEFAULT 'USD',
      currency_symbol TEXT NOT NULL DEFAULT '$',
      amount REAL NOT NULL,
      base_amount_usd REAL NOT NULL DEFAULT 0,
      voucher_code TEXT DEFAULT NULL,
      discount_percent REAL DEFAULT 0,
      discount_amount REAL DEFAULT 0,
      metadata_json TEXT,
      status TEXT NOT NULL DEFAULT 'unpaid' CHECK(status IN ('unpaid', 'pending_verification', 'accepted', 'not_received', 'cancelled')),
      fulfilled INTEGER DEFAULT 0,
      fulfilled_ref_id INTEGER DEFAULT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS paypal_payments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      transaction_code TEXT UNIQUE NOT NULL,
      invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
      invoice_number TEXT NOT NULL,
      student_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      payment_channel TEXT NOT NULL DEFAULT 'paypal_qr' CHECK(payment_channel IN ('paypal_qr', 'paypal_direct', 'paypal_details', 'paypal_checkout', 'paypal_manual', 'gcash_qr', 'gcash_direct', 'gcash_details', 'bank_qr', 'bank_details', 'bank_transfer')),
      amount REAL NOT NULL,
      currency_code TEXT NOT NULL,
      currency_symbol TEXT NOT NULL,
      recipient_name TEXT NOT NULL,
      recipient_contact TEXT NOT NULL,
      paypal_order_id TEXT DEFAULT NULL,
      paypal_capture_id TEXT DEFAULT NULL,
      paypal_reference_number TEXT DEFAULT NULL,
      payment_date TEXT,
      proof_image_data TEXT NOT NULL,
      proof_filename TEXT NOT NULL,
      proof_mime_type TEXT NOT NULL,
      proof_file_size INTEGER NOT NULL,
      proof_sha256 TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'accepted', 'not_received')),
      admin_notes TEXT DEFAULT NULL,
      verified_by INTEGER REFERENCES users(id),
      verified_by_name TEXT DEFAULT NULL,
      verified_at DATETIME DEFAULT NULL,
      submitted_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS payment_audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      payment_id INTEGER REFERENCES paypal_payments(id) ON DELETE CASCADE,
      invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
      actor_id INTEGER REFERENCES users(id),
      actor_name TEXT,
      actor_role TEXT,
      action TEXT NOT NULL,
      previous_status TEXT,
      new_status TEXT,
      amount REAL,
      currency_code TEXT,
      notes TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    -- Enforce case-insensitive uniqueness and relational indexes across the entire system
    CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email_nocase ON users(email COLLATE NOCASE);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_vouchers_code_nocase ON vouchers(code COLLATE NOCASE);
    CREATE INDEX IF NOT EXISTS idx_tutor_payout_requests_tutor ON tutor_payout_requests(tutor_id);
    CREATE INDEX IF NOT EXISTS idx_wallet_support_student ON wallet_support_messages(student_id);
    CREATE INDEX IF NOT EXISTS idx_wallet_forfeitures_student ON wallet_forfeitures(student_id);
    CREATE INDEX IF NOT EXISTS idx_invoices_student ON invoices(student_id);
    CREATE INDEX IF NOT EXISTS idx_paypal_payments_invoice ON paypal_payments(invoice_id);
    CREATE INDEX IF NOT EXISTS idx_paypal_payments_student ON paypal_payments(student_id);
    CREATE INDEX IF NOT EXISTS idx_paypal_payments_status ON paypal_payments(status);
    CREATE INDEX IF NOT EXISTS idx_payment_audit_invoice ON payment_audit_logs(invoice_id);
    CREATE INDEX IF NOT EXISTS idx_student_profiles_user_id ON student_profiles(user_id);
    CREATE INDEX IF NOT EXISTS idx_tutor_profiles_user_id ON tutor_profiles(user_id);
    CREATE INDEX IF NOT EXISTS idx_teacher_applications_user_id ON teacher_applications(user_id);
    CREATE INDEX IF NOT EXISTS idx_tutoring_requests_student ON tutoring_requests(student_id);
    CREATE INDEX IF NOT EXISTS idx_tutoring_requests_tutor ON tutoring_requests(tutor_id);
    CREATE INDEX IF NOT EXISTS idx_tutor_tasks_tutor ON tutor_tasks(tutor_id);
    CREATE INDEX IF NOT EXISTS idx_tutor_tasks_student ON tutor_tasks(student_id);
    CREATE INDEX IF NOT EXISTS idx_tutor_occupied_tutor ON tutor_occupied_slots(tutor_id);
    CREATE INDEX IF NOT EXISTS idx_student_occupied_student ON student_occupied_slots(student_id);
    CREATE INDEX IF NOT EXISTS idx_tutor_date_notes_tutor ON tutor_date_notes(tutor_id, date);
    CREATE INDEX IF NOT EXISTS idx_tutor_date_hours_tutor ON tutor_date_hours(tutor_id, date);
    CREATE INDEX IF NOT EXISTS idx_reviews_tutor ON reviews(tutor_id);
    CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id);
    CREATE INDEX IF NOT EXISTS idx_subscriptions_user ON student_subscriptions(user_id);
    CREATE INDEX IF NOT EXISTS idx_oauth_linked_user ON oauth_linked_accounts(user_id);

    CREATE TABLE IF NOT EXISTS realtime_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      target_user_id INTEGER,
      target_role TEXT,
      event_type TEXT NOT NULL,
      payload TEXT NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_realtime_events_target ON realtime_events(target_user_id, id);
    CREATE INDEX IF NOT EXISTS idx_realtime_events_role ON realtime_events(target_role, id);

    CREATE TABLE IF NOT EXISTS password_reset_codes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT NOT NULL,
      recovery_email TEXT NOT NULL,
      user_id INTEGER,
      code_hash TEXT NOT NULL,
      reset_token TEXT,
      attempts INTEGER DEFAULT 0,
      verified INTEGER DEFAULT 0,
      consumed INTEGER DEFAULT 0,
      used_at DATETIME,
      last_sent_at INTEGER DEFAULT 0,
      expires_at INTEGER NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_password_reset_email ON password_reset_codes(email);

    CREATE TABLE IF NOT EXISTS consumed_reset_nonces (
      nonce TEXT PRIMARY KEY,
      email TEXT,
      consumed_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS platform_settings (
      key TEXT PRIMARY KEY,
      value TEXT,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS academic_rate_tiers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      badge TEXT NOT NULL,
      title TEXT NOT NULL,
      min_rate REAL NOT NULL DEFAULT 0,
      max_rate REAL,
      rate_label TEXT,
      description TEXT,
      features_json TEXT DEFAULT '[]',
      is_highlighted INTEGER DEFAULT 0,
      display_order INTEGER DEFAULT 0,
      created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS student_achievements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tutor_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      student_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      title TEXT NOT NULL,
      category TEXT NOT NULL CHECK(category IN ('drawing', 'craft')),
      category_label TEXT NOT NULL,
      award TEXT NOT NULL DEFAULT 'Aviora Student Showcase',
      student_name TEXT NOT NULL,
      student_grade TEXT NOT NULL,
      student_avatar TEXT NOT NULL,
      mentor_name TEXT NOT NULL,
      mentor_specialty TEXT NOT NULL,
      summary TEXT NOT NULL,
      reflection TEXT NOT NULL,
      materials TEXT NOT NULL,
      image_data TEXT NOT NULL,
      image_mime TEXT DEFAULT 'image/png',
      image_filename TEXT,
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'approved', 'rejected')),
      admin_notes TEXT,
      reviewed_by INTEGER REFERENCES users(id),
      reviewed_at DATETIME,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_student_achievements_status ON student_achievements(status);
    CREATE INDEX IF NOT EXISTS idx_student_achievements_tutor ON student_achievements(tutor_id);

    CREATE TABLE IF NOT EXISTS buddy_ratings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id INTEGER NOT NULL REFERENCES buddy_sessions(id) ON DELETE CASCADE,
      reviewer_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      reviewed_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      rating INTEGER NOT NULL CHECK(rating BETWEEN 1 AND 5),
      comment TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(session_id, reviewer_id)
    );
    CREATE INDEX IF NOT EXISTS idx_buddy_ratings_session ON buddy_ratings(session_id);
    CREATE INDEX IF NOT EXISTS idx_buddy_ratings_reviewed ON buddy_ratings(reviewed_user_id);

    CREATE TABLE IF NOT EXISTS buddy_conversational_questions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      question_key TEXT UNIQUE NOT NULL,
      concept_key TEXT UNIQUE NOT NULL,
      category_key TEXT NOT NULL,
      category_label TEXT NOT NULL,
      prompt_topic TEXT NOT NULL,
      question_text TEXT NOT NULL,
      follow_ups_json TEXT DEFAULT '[]',
      is_active INTEGER DEFAULT 1,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_buddy_q_pool_cat ON buddy_conversational_questions(category_key, is_active);

    CREATE TABLE IF NOT EXISTS student_question_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      question_id INTEGER REFERENCES buddy_conversational_questions(id) ON DELETE SET NULL,
      question_key TEXT NOT NULL,
      concept_key TEXT NOT NULL,
      session_id INTEGER REFERENCES buddy_sessions(id) ON DELETE SET NULL,
      discussed INTEGER DEFAULT 0,
      presented_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(user_id, question_key),
      UNIQUE(user_id, concept_key)
    );
    CREATE INDEX IF NOT EXISTS idx_student_q_history_user ON student_question_history(user_id, presented_at DESC);
  `);

  // Synchronize curated natural conversational question pool cleanly into SQLite
  try {
    const upsertBuddyQuestion = db.prepare(`
      INSERT INTO buddy_conversational_questions (
        question_key, concept_key, category_key, category_label, prompt_topic, question_text, follow_ups_json, is_active
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 1)
      ON CONFLICT(question_key) DO UPDATE SET
        concept_key = excluded.concept_key,
        category_key = excluded.category_key,
        category_label = excluded.category_label,
        prompt_topic = excluded.prompt_topic,
        question_text = excluded.question_text,
        follow_ups_json = excluded.follow_ups_json,
        is_active = 1
    `);
    const syncPoolTx = db.transaction((items) => {
      for (const item of items) {
        upsertBuddyQuestion.run(
          item.question_key,
          item.concept_key,
          item.category_key,
          item.category_label,
          item.prompt_topic,
          item.question,
          JSON.stringify(item.follow_ups || [])
        );
      }
    });
    syncPoolTx(BUDDY_CONVERSATIONAL_QUESTIONS);
  } catch (e) {
    console.warn('Buddy conversational question pool sync notice:', e.message);
  }

  // Ensure existing payment_settings tables have PayPal, GCash, and Bank Transfer columns
  try {
    const psCols = db.prepare("PRAGMA table_info(payment_settings)").all();
    const psAlterCols = [
      ['paypal_email', "TEXT DEFAULT 'snmanalo26@gmail.com'"],
      ['gcash_holder_name', "TEXT DEFAULT 'ST******E N****E M.'"],
      ['gcash_number', "TEXT DEFAULT '09945586658'"],
      ['gcash_qr_image', 'TEXT DEFAULT NULL'],
      ['gcash_qr_filename', 'TEXT DEFAULT NULL'],
      ['gcash_qr_mime_type', 'TEXT DEFAULT NULL'],
      ['gcash_qr_updated_at', 'DATETIME'],
      ['gcash_qr_updated_by', 'INTEGER REFERENCES users(id)'],
      ['bank_name', "TEXT DEFAULT ''"],
      ['bank_account_name', "TEXT DEFAULT ''"],
      ['bank_account_number', "TEXT DEFAULT ''"],
      ['bank_routing_info', "TEXT DEFAULT ''"],
      ['bank_instructions', "TEXT DEFAULT ''"],
      ['bank_qr_image', 'TEXT DEFAULT NULL'],
      ['bank_qr_filename', 'TEXT DEFAULT NULL'],
      ['bank_qr_mime_type', 'TEXT DEFAULT NULL'],
      ['bank_qr_updated_at', 'DATETIME'],
      ['bank_qr_updated_by', 'INTEGER REFERENCES users(id)']
    ];
    for (const [colName, colDef] of psAlterCols) {
      if (psCols.length > 0 && !psCols.some(c => c.name === colName)) {
        db.prepare(`ALTER TABLE payment_settings ADD COLUMN ${colName} ${colDef}`).run();
      }
    }
  } catch (e) { }

  // Ensure existing paypal_payments tables allow PayPal, GCash & Bank channels
  try {
    const ppTbl = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='paypal_payments'").get();
    if (ppTbl && ppTbl.sql && (!ppTbl.sql.includes('paypal_direct') || !ppTbl.sql.includes('gcash_qr') || !ppTbl.sql.includes('bank_transfer'))) {
      db.pragma('foreign_keys = OFF');
      try {
        db.transaction(() => {
          db.exec(`
            CREATE TABLE paypal_payments_migrated (
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              transaction_code TEXT UNIQUE NOT NULL,
              invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
              invoice_number TEXT NOT NULL,
              student_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
              payment_channel TEXT NOT NULL DEFAULT 'paypal_qr' CHECK(payment_channel IN ('paypal_qr', 'paypal_direct', 'paypal_details', 'paypal_checkout', 'paypal_manual', 'gcash_qr', 'gcash_direct', 'gcash_details', 'bank_qr', 'bank_details', 'bank_transfer')),
              amount REAL NOT NULL,
              currency_code TEXT NOT NULL,
              currency_symbol TEXT NOT NULL,
              recipient_name TEXT NOT NULL,
              recipient_contact TEXT NOT NULL,
              paypal_order_id TEXT DEFAULT NULL,
              paypal_capture_id TEXT DEFAULT NULL,
              paypal_reference_number TEXT DEFAULT NULL,
              payment_date TEXT,
              proof_image_data TEXT NOT NULL,
              proof_filename TEXT NOT NULL,
              proof_mime_type TEXT NOT NULL,
              proof_file_size INTEGER NOT NULL,
              proof_sha256 TEXT NOT NULL,
              status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'accepted', 'not_received')),
              admin_notes TEXT DEFAULT NULL,
              verified_by INTEGER REFERENCES users(id),
              verified_by_name TEXT DEFAULT NULL,
              verified_at DATETIME DEFAULT NULL,
              submitted_at DATETIME DEFAULT CURRENT_TIMESTAMP,
              updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
            );
            INSERT INTO paypal_payments_migrated SELECT * FROM paypal_payments;
            DROP TABLE paypal_payments;
            ALTER TABLE paypal_payments_migrated RENAME TO paypal_payments;
            CREATE INDEX IF NOT EXISTS idx_paypal_payments_invoice ON paypal_payments(invoice_id);
            CREATE INDEX IF NOT EXISTS idx_paypal_payments_student ON paypal_payments(student_id);
            CREATE INDEX IF NOT EXISTS idx_paypal_payments_status ON paypal_payments(status);
          `);
        })();
      } finally {
        db.pragma('foreign_keys = ON');
      }
    }
  } catch (e) {
    console.warn('paypal_payments migration warning:', e.message);
  }

  try {
    const userCols = db.prepare("PRAGMA table_info(users)").all();
    if (userCols.length > 0 && !userCols.some(c => c.name === 'wallet_balance')) {
      db.prepare("ALTER TABLE users ADD COLUMN wallet_balance REAL DEFAULT 0.00").run();
    }
    db.prepare("UPDATE users SET wallet_balance = 0.00 WHERE wallet_balance IS NULL").run();
    if (!userCols.some(c => c.name === 'wallet_tutor_id')) {
      db.prepare("ALTER TABLE users ADD COLUMN wallet_tutor_id INTEGER REFERENCES users(id)").run();
    }
  } catch (e) { }
  try {
    db.prepare("ALTER TABLE users ADD COLUMN auth_provider TEXT DEFAULT 'local'").run();
  } catch (e) { }
  try {
    db.prepare("ALTER TABLE users ADD COLUMN oauth_id TEXT").run();
  } catch (e) { }
  try {
    db.prepare("ALTER TABLE tutoring_requests ADD COLUMN payment_method TEXT DEFAULT 'card'").run();
  } catch (e) { }
  try {
    db.prepare("ALTER TABLE tutoring_requests ADD COLUMN room_status TEXT DEFAULT 'closed'").run();
  } catch (e) { }
  try {
    db.prepare("ALTER TABLE tutoring_requests ADD COLUMN room_started_at DATETIME").run();
  } catch (e) { }
  try {
    const prefCols = db.prepare("PRAGMA table_info(user_preferences)").all();
    if (prefCols.length > 0 && !prefCols.some(c => c.name === 'font_size')) {
      db.prepare("ALTER TABLE user_preferences ADD COLUMN font_size TEXT DEFAULT 'normal'").run();
    }
  } catch (e) { }
  try {
    const studentCols = db.prepare("PRAGMA table_info(student_profiles)").all();
    if (studentCols.length > 0 && !studentCols.some(c => c.name === 'availability_schedule')) {
      db.prepare("ALTER TABLE student_profiles ADD COLUMN availability_schedule TEXT").run();
    }
  } catch (e) { }
  try {
    const userCols = db.prepare("PRAGMA table_info(users)").all();
    if (userCols.length > 0) {
      if (!userCols.some(c => c.name === 'is_online')) {
        db.prepare("ALTER TABLE users ADD COLUMN is_online INTEGER DEFAULT 0").run();
      }
      if (!userCols.some(c => c.name === 'last_active_at')) {
        db.prepare("ALTER TABLE users ADD COLUMN last_active_at DATETIME").run();
      }
    }
  } catch (e) { }
  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS tutor_payout_requests (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tutor_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        amount REAL NOT NULL,
        gross_amount REAL DEFAULT 0,
        commission_cut REAL DEFAULT 0,
        status TEXT DEFAULT 'pending' CHECK(status IN ('pending', 'approved', 'disbursed', 'rejected')),
        month_key TEXT,
        notes TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
      CREATE INDEX IF NOT EXISTS idx_tutor_payout_requests_tutor ON tutor_payout_requests(tutor_id);
    `);
  } catch (e) { }
  try {
    const msgCols = db.prepare("PRAGMA table_info(messages)").all();
    if (msgCols.length > 0) {
      if (!msgCols.some(c => c.name === 'status')) {
        db.prepare("ALTER TABLE messages ADD COLUMN status TEXT DEFAULT 'sent'").run();
      }
      if (!msgCols.some(c => c.name === 'delivered_at')) {
        db.prepare("ALTER TABLE messages ADD COLUMN delivered_at DATETIME").run();
      }
      if (!msgCols.some(c => c.name === 'read_at')) {
        db.prepare("ALTER TABLE messages ADD COLUMN read_at DATETIME").run();
      }
      if (!msgCols.some(c => c.name === 'is_edited')) {
        db.prepare("ALTER TABLE messages ADD COLUMN is_edited INTEGER DEFAULT 0").run();
      }
      if (!msgCols.some(c => c.name === 'edited_at')) {
        db.prepare("ALTER TABLE messages ADD COLUMN edited_at DATETIME").run();
      }
      if (!msgCols.some(c => c.name === 'attachment_url')) {
        db.prepare("ALTER TABLE messages ADD COLUMN attachment_url TEXT").run();
      }
      if (!msgCols.some(c => c.name === 'attachment_name')) {
        db.prepare("ALTER TABLE messages ADD COLUMN attachment_name TEXT").run();
      }
      if (!msgCols.some(c => c.name === 'attachment_type')) {
        db.prepare("ALTER TABLE messages ADD COLUMN attachment_type TEXT").run();
      }
      if (!msgCols.some(c => c.name === 'attachment_size')) {
        db.prepare("ALTER TABLE messages ADD COLUMN attachment_size TEXT").run();
      }
      if (!msgCols.some(c => c.name === 'conversation_id')) {
        db.prepare("ALTER TABLE messages ADD COLUMN conversation_id TEXT").run();
      }
      db.prepare("CREATE INDEX IF NOT EXISTS idx_messages_conversation_id ON messages(conversation_id)").run();
    }
  } catch (e) { }
  try {
    const tutorCols = db.prepare("PRAGMA table_info(tutor_profiles)").all();
    if (tutorCols.length > 0 && !tutorCols.some(c => c.name === 'subject_rates')) {
      db.prepare("ALTER TABLE tutor_profiles ADD COLUMN subject_rates TEXT").run();
    }
  } catch (e) { }
  try {
    const appCols = db.prepare("PRAGMA table_info(teacher_applications)").all();
    if (appCols.length > 0 && !appCols.some(c => c.name === 'subject_rates')) {
      db.prepare("ALTER TABLE teacher_applications ADD COLUMN subject_rates TEXT").run();
    }
  } catch (e) { }
  try {
    const taskCols = db.prepare("PRAGMA table_info(tutor_tasks)").all();
    if (taskCols.length > 0) {
      if (!taskCols.some(c => c.name === 'activity_link')) {
        db.prepare("ALTER TABLE tutor_tasks ADD COLUMN activity_link TEXT").run();
      }
      if (!taskCols.some(c => c.name === 'attachment_url')) {
        db.prepare("ALTER TABLE tutor_tasks ADD COLUMN attachment_url TEXT").run();
      }
      if (!taskCols.some(c => c.name === 'attachment_name')) {
        db.prepare("ALTER TABLE tutor_tasks ADD COLUMN attachment_name TEXT").run();
      }
    }
  } catch (e) { }
  try {
    try {
      const userCols = db.prepare("PRAGMA table_info(users)").all();
      if (userCols.length > 0 && !userCols.some(c => c.name === 'country')) {
        db.prepare("ALTER TABLE users ADD COLUMN country TEXT DEFAULT 'United States'").run();
      }
    } catch (e) { }

    try {
      const prefCols = db.prepare("PRAGMA table_info(user_preferences)").all();
      if (prefCols.length > 0 && !prefCols.some(c => c.name === 'country')) {
        db.prepare("ALTER TABLE user_preferences ADD COLUMN country TEXT DEFAULT 'United States'").run();
      }
      if (prefCols.length > 0 && !prefCols.some(c => c.name === 'tutor_signup_profile')) {
        db.prepare("ALTER TABLE user_preferences ADD COLUMN tutor_signup_profile TEXT").run();
      }
      if (prefCols.length > 0 && !prefCols.some(c => c.name === 'registration_immutable')) {
        db.prepare("ALTER TABLE user_preferences ADD COLUMN registration_immutable TEXT").run();
      }
    } catch (e) { }

    try {
      const tutorCols = db.prepare("PRAGMA table_info(tutor_profiles)").all();
      if (tutorCols.length > 0) {
        if (!tutorCols.some(c => c.name === 'country')) {
          db.prepare("ALTER TABLE tutor_profiles ADD COLUMN country TEXT DEFAULT 'United States'").run();
        }
        if (!tutorCols.some(c => c.name === 'timezone')) {
          db.prepare("ALTER TABLE tutor_profiles ADD COLUMN timezone TEXT DEFAULT 'America/New_York'").run();
        }
        if (!tutorCols.some(c => c.name === 'avatar_url')) {
          db.prepare("ALTER TABLE tutor_profiles ADD COLUMN avatar_url TEXT").run();
        }
        db.prepare(`
        UPDATE tutor_profiles 
        SET avatar_url = (SELECT avatar_url FROM users WHERE users.id = tutor_profiles.user_id)
        WHERE (avatar_url IS NULL OR avatar_url = '') 
          AND EXISTS (SELECT 1 FROM users WHERE users.id = tutor_profiles.user_id AND avatar_url IS NOT NULL AND avatar_url != '')
      `).run();
      }
    } catch (e) { }

    try {
      const appCols = db.prepare("PRAGMA table_info(teacher_applications)").all();
      if (appCols.length > 0) {
        if (!appCols.some(c => c.name === 'country')) {
          db.prepare("ALTER TABLE teacher_applications ADD COLUMN country TEXT DEFAULT 'United States'").run();
        }
        if (!appCols.some(c => c.name === 'timezone')) {
          db.prepare("ALTER TABLE teacher_applications ADD COLUMN timezone TEXT DEFAULT 'America/New_York'").run();
        }
        if (!appCols.some(c => c.name === 'intro_video_file')) {
          db.prepare("ALTER TABLE teacher_applications ADD COLUMN intro_video_file TEXT").run();
        }
        if (!appCols.some(c => c.name === 'intro_video_filename')) {
          db.prepare("ALTER TABLE teacher_applications ADD COLUMN intro_video_filename TEXT").run();
        }
        if (!appCols.some(c => c.name === 'intro_video_duration')) {
          db.prepare("ALTER TABLE teacher_applications ADD COLUMN intro_video_duration INTEGER").run();
        }
        if (!appCols.some(c => c.name === 'interview_scheduled_iso')) {
          db.prepare("ALTER TABLE teacher_applications ADD COLUMN interview_scheduled_iso TEXT").run();
        }
        if (!appCols.some(c => c.name === 'interview_room_status')) {
          db.prepare("ALTER TABLE teacher_applications ADD COLUMN interview_room_status TEXT DEFAULT 'closed'").run();
        }
        if (!appCols.some(c => c.name === 'interview_room_started_at')) {
          db.prepare("ALTER TABLE teacher_applications ADD COLUMN interview_room_started_at DATETIME").run();
        }
        if (!appCols.some(c => c.name === 'interview_reminder_24h_sent_at')) {
          db.prepare("ALTER TABLE teacher_applications ADD COLUMN interview_reminder_24h_sent_at DATETIME").run();
        }
        if (!appCols.some(c => c.name === 'interview_reminder_1h_sent_at')) {
          db.prepare("ALTER TABLE teacher_applications ADD COLUMN interview_reminder_1h_sent_at DATETIME").run();
        }
      }
    } catch (e) { }

    try {
      const reqCols = db.prepare("PRAGMA table_info(tutoring_requests)").all();
      if (reqCols.length > 0) {
        if (!reqCols.some(c => c.name === 'tutor_date')) {
          db.prepare("ALTER TABLE tutoring_requests ADD COLUMN tutor_date TEXT").run();
        }
        if (!reqCols.some(c => c.name === 'tutor_time')) {
          db.prepare("ALTER TABLE tutoring_requests ADD COLUMN tutor_time TEXT").run();
        }
        if (!reqCols.some(c => c.name === 'tutor_timezone')) {
          db.prepare("ALTER TABLE tutoring_requests ADD COLUMN tutor_timezone TEXT").run();
        }
        if (!reqCols.some(c => c.name === 'student_timezone')) {
          db.prepare("ALTER TABLE tutoring_requests ADD COLUMN student_timezone TEXT").run();
        }
        if (!reqCols.some(c => c.name === 'lesson_summary')) {
          db.prepare("ALTER TABLE tutoring_requests ADD COLUMN lesson_summary TEXT").run();
        }
        if (!reqCols.some(c => c.name === 'summary_sent_at')) {
          db.prepare("ALTER TABLE tutoring_requests ADD COLUMN summary_sent_at DATETIME").run();
        }
        if (!reqCols.some(c => c.name === 'lesson_transcript')) {
          db.prepare("ALTER TABLE tutoring_requests ADD COLUMN lesson_transcript TEXT").run();
        }
        if (!reqCols.some(c => c.name === 'transcript_sent_at')) {
          db.prepare("ALTER TABLE tutoring_requests ADD COLUMN transcript_sent_at DATETIME").run();
        }
        if (!reqCols.some(c => c.name === 'cancelled_by')) {
          db.prepare("ALTER TABLE tutoring_requests ADD COLUMN cancelled_by INTEGER REFERENCES users(id)").run();
        }
        if (!reqCols.some(c => c.name === 'cancellation_reason')) {
          db.prepare("ALTER TABLE tutoring_requests ADD COLUMN cancellation_reason TEXT").run();
        }
        if (!reqCols.some(c => c.name === 'cancelled_at')) {
          db.prepare("ALTER TABLE tutoring_requests ADD COLUMN cancelled_at DATETIME").run();
        }
        if (!reqCols.some(c => c.name === 'subscription_id')) {
          db.prepare("ALTER TABLE tutoring_requests ADD COLUMN subscription_id INTEGER REFERENCES student_subscriptions(id) ON DELETE SET NULL").run();
        }
        if (!reqCols.some(c => c.name === 'rescheduled_at')) {
          db.prepare("ALTER TABLE tutoring_requests ADD COLUMN rescheduled_at DATETIME").run();
        }
        if (!reqCols.some(c => c.name === 'rescheduled_by')) {
          db.prepare("ALTER TABLE tutoring_requests ADD COLUMN rescheduled_by INTEGER REFERENCES users(id)").run();
        }
        if (!reqCols.some(c => c.name === 'reschedule_count')) {
          db.prepare("ALTER TABLE tutoring_requests ADD COLUMN reschedule_count INTEGER DEFAULT 0").run();
        }
        if (!reqCols.some(c => c.name === 'duration_limit_notified_at')) {
          db.prepare("ALTER TABLE tutoring_requests ADD COLUMN duration_limit_notified_at DATETIME").run();
        }
        if (!reqCols.some(c => c.name === 'room_ended_at')) {
          db.prepare("ALTER TABLE tutoring_requests ADD COLUMN room_ended_at DATETIME").run();
        }
        if (!reqCols.some(c => c.name === 'actual_duration_seconds')) {
          db.prepare("ALTER TABLE tutoring_requests ADD COLUMN actual_duration_seconds INTEGER DEFAULT 0").run();
        }
        if (!reqCols.some(c => c.name === 'timer_accumulated_seconds')) {
          db.prepare("ALTER TABLE tutoring_requests ADD COLUMN timer_accumulated_seconds INTEGER DEFAULT 0").run();
        }
        if (!reqCols.some(c => c.name === 'timer_last_resumed_at')) {
          db.prepare("ALTER TABLE tutoring_requests ADD COLUMN timer_last_resumed_at DATETIME").run();
        }
      }
    } catch (e) { }

    try {
      const buddyCols = db.prepare("PRAGMA table_info(buddy_sessions)").all();
      if (buddyCols && buddyCols.length > 0) {
        if (!buddyCols.some(c => c.name === 'student1_attended')) {
          db.prepare("ALTER TABLE buddy_sessions ADD COLUMN student1_attended INTEGER DEFAULT 0").run();
        }
        if (!buddyCols.some(c => c.name === 'student2_attended')) {
          db.prepare("ALTER TABLE buddy_sessions ADD COLUMN student2_attended INTEGER DEFAULT 0").run();
        }
        if (!buddyCols.some(c => c.name === 'student1_refunded')) {
          db.prepare("ALTER TABLE buddy_sessions ADD COLUMN student1_refunded INTEGER DEFAULT 0").run();
        }
        if (!buddyCols.some(c => c.name === 'student2_refunded')) {
          db.prepare("ALTER TABLE buddy_sessions ADD COLUMN student2_refunded INTEGER DEFAULT 0").run();
        }
        if (!buddyCols.some(c => c.name === 'duration_minutes')) {
          db.prepare("ALTER TABLE buddy_sessions ADD COLUMN duration_minutes INTEGER DEFAULT 30").run();
        }
        if (!buddyCols.some(c => c.name === 'cancelled_by')) {
          db.prepare("ALTER TABLE buddy_sessions ADD COLUMN cancelled_by INTEGER REFERENCES users(id)").run();
        }
        if (!buddyCols.some(c => c.name === 'cancellation_reason')) {
          db.prepare("ALTER TABLE buddy_sessions ADD COLUMN cancellation_reason TEXT").run();
        }
        if (!buddyCols.some(c => c.name === 'cancelled_at')) {
          db.prepare("ALTER TABLE buddy_sessions ADD COLUMN cancelled_at DATETIME").run();
        }
        if (!buddyCols.some(c => c.name === 'scheduled_timezone')) {
          db.prepare("ALTER TABLE buddy_sessions ADD COLUMN scheduled_timezone TEXT").run();
        }
      }
      // Update legacy seeded buddy sessions only (never overwrite user-created/edited sessions)
      db.prepare("UPDATE buddy_sessions SET scheduled_time = '16:00 - 16:30 (30m)' WHERE session_code = 'BUDDY-7482' AND scheduled_time LIKE '%16:50%'").run();
      db.prepare("UPDATE buddy_sessions SET scheduled_time = '17:00 - 17:30 (30m)' WHERE session_code = 'BUDDY-9134' AND scheduled_time LIKE '%17:50%'").run();
      db.prepare("UPDATE buddy_sessions SET duration_minutes = 30 WHERE session_code IN ('BUDDY-7482', 'BUDDY-9134', 'BUDDY-3829') AND (duration_minutes IS NULL OR duration_minutes = 50)").run();
    } catch (e) {
      console.warn('Buddy session migration notice:', e.message);
    }

    try {
      const userCols = db.prepare("PRAGMA table_info(users)").all();
      if (userCols && userCols.length > 0) {
        if (!userCols.some(c => c.name === 'trial_used')) {
          db.prepare("ALTER TABLE users ADD COLUMN trial_used INTEGER DEFAULT 0").run();
        }
        if (!userCols.some(c => c.name === 'trial_used_at')) {
          db.prepare("ALTER TABLE users ADD COLUMN trial_used_at DATETIME").run();
        }
        // Monotonically backfill permanent trial usage from existing trial subscriptions, bookings, and accepted invoices
        db.prepare(`
        UPDATE users
        SET trial_used = 1,
            trial_used_at = COALESCE(trial_used_at, CURRENT_TIMESTAMP)
        WHERE COALESCE(trial_used, 0) = 0
          AND (
            EXISTS (
              SELECT 1 FROM student_subscriptions ss
              WHERE ss.user_id = users.id
                AND COALESCE(ss.is_trial, 0) = 1
                AND LOWER(COALESCE(ss.status, '')) IN ('active', 'expired', 'exhausted', 'overdue')
            )
            OR EXISTS (
              SELECT 1 FROM tutoring_requests tr
              WHERE tr.student_id = users.id
                AND LOWER(COALESCE(tr.payment_method, '')) IN ('trial', 'free_trial')
                AND LOWER(COALESCE(tr.status, '')) != 'cancelled'
            )
            OR EXISTS (
              SELECT 1 FROM invoices inv
              WHERE inv.student_id = users.id
                AND inv.item_type = 'trial_lesson'
                AND (COALESCE(inv.fulfilled, 0) = 1 OR LOWER(COALESCE(inv.status, '')) = 'accepted')
            )
          )
      `).run();
      }

      const notifCols = db.prepare("PRAGMA table_info(notifications)").all();
      if (notifCols && notifCols.length > 0) {
        if (!notifCols.some(c => c.name === 'email_sent')) {
          db.prepare("ALTER TABLE notifications ADD COLUMN email_sent INTEGER DEFAULT 1").run();
        }
        if (!notifCols.some(c => c.name === 'email_recipient')) {
          db.prepare("ALTER TABLE notifications ADD COLUMN email_recipient TEXT").run();
        }
        if (!notifCols.some(c => c.name === 'email_sent_at')) {
          db.prepare("ALTER TABLE notifications ADD COLUMN email_sent_at DATETIME").run();
        }
        if (!notifCols.some(c => c.name === 'email_provider')) {
          db.prepare("ALTER TABLE notifications ADD COLUMN email_provider TEXT DEFAULT 'gmail_free_api'").run();
        }
        if (!notifCols.some(c => c.name === 'email_subject')) {
          db.prepare("ALTER TABLE notifications ADD COLUMN email_subject TEXT").run();
        }
        if (!notifCols.some(c => c.name === 'in_app_visible')) {
          db.prepare("ALTER TABLE notifications ADD COLUMN in_app_visible INTEGER DEFAULT 1").run();
        }
      }

      const emailLogCols = db.prepare("PRAGMA table_info(email_notifications_log)").all();
      if (emailLogCols && emailLogCols.length > 0) {
        if (!emailLogCols.some(c => c.name === 'dedup_key')) {
          db.prepare("ALTER TABLE email_notifications_log ADD COLUMN dedup_key TEXT").run();
        }
        if (!emailLogCols.some(c => c.name === 'attempts')) {
          db.prepare("ALTER TABLE email_notifications_log ADD COLUMN attempts INTEGER DEFAULT 0").run();
        }
        if (!emailLogCols.some(c => c.name === 'last_error')) {
          db.prepare("ALTER TABLE email_notifications_log ADD COLUMN last_error TEXT").run();
        }
      }

      const resetCols = db.prepare("PRAGMA table_info(password_reset_codes)").all();
      if (resetCols && resetCols.length > 0) {
        if (!resetCols.some(c => c.name === 'consumed')) {
          db.prepare("ALTER TABLE password_reset_codes ADD COLUMN consumed INTEGER DEFAULT 0").run();
        }
        if (!resetCols.some(c => c.name === 'used_at')) {
          db.prepare("ALTER TABLE password_reset_codes ADD COLUMN used_at DATETIME").run();
        }
        if (!resetCols.some(c => c.name === 'last_sent_at')) {
          db.prepare("ALTER TABLE password_reset_codes ADD COLUMN last_sent_at INTEGER DEFAULT 0").run();
        }
      }

      const prefCols = db.prepare("PRAGMA table_info(user_preferences)").all();
      if (prefCols && prefCols.length > 0) {
        if (!prefCols.some(c => c.name === 'notif_gmail')) {
          db.prepare("ALTER TABLE user_preferences ADD COLUMN notif_gmail INTEGER DEFAULT 1").run();
        }
        if (!prefCols.some(c => c.name === 'notif_website')) {
          db.prepare("ALTER TABLE user_preferences ADD COLUMN notif_website INTEGER DEFAULT 1").run();
        }
        if (!prefCols.some(c => c.name === 'notif_security_emails')) {
          db.prepare("ALTER TABLE user_preferences ADD COLUMN notif_security_emails INTEGER DEFAULT 1").run();
        }
        if (!prefCols.some(c => c.name === 'notif_announcements')) {
          db.prepare("ALTER TABLE user_preferences ADD COLUMN notif_announcements INTEGER DEFAULT 1").run();
        }
        if (!prefCols.some(c => c.name === 'notif_transactions')) {
          db.prepare("ALTER TABLE user_preferences ADD COLUMN notif_transactions INTEGER DEFAULT 1").run();
        }
        if (!prefCols.some(c => c.name === 'linked_gmail')) {
          db.prepare("ALTER TABLE user_preferences ADD COLUMN linked_gmail TEXT").run();
        }
      }

      // Backfill linked_gmail in user_preferences from users.email
      db.prepare(`
      UPDATE user_preferences
      SET linked_gmail = (SELECT email FROM users WHERE users.id = user_preferences.user_id),
          notif_gmail = COALESCE(notif_gmail, 1)
      WHERE linked_gmail IS NULL OR linked_gmail = ''
    `).run();

      // Backfill email_recipient and email_sent on existing notifications
      db.prepare(`
      UPDATE notifications
      SET email_sent = 1,
          email_recipient = COALESCE(email_recipient, (SELECT email FROM users WHERE users.id = notifications.user_id)),
          email_sent_at = COALESCE(email_sent_at, created_at),
          email_provider = COALESCE(email_provider, 'gmail_free_api'),
          email_subject = COALESCE(email_subject, '[Aviora Education] ' || title)
      WHERE email_recipient IS NULL OR email_sent IS NULL OR email_sent = 0
    `).run();

      // Ensure rate_currency column on tutor_profiles and teacher_applications
      const tpCols = db.prepare("PRAGMA table_info(tutor_profiles)").all();
      if (tpCols && tpCols.length > 0 && !tpCols.some(c => c.name === 'rate_currency')) {
        db.prepare("ALTER TABLE tutor_profiles ADD COLUMN rate_currency TEXT DEFAULT 'USD'").run();
      }
      const taCols = db.prepare("PRAGMA table_info(teacher_applications)").all();
      if (taCols && taCols.length > 0 && !taCols.some(c => c.name === 'rate_currency')) {
        db.prepare("ALTER TABLE teacher_applications ADD COLUMN rate_currency TEXT DEFAULT 'USD'").run();
      }

      // Set rate_currency = 'PHP' for tutors in the Philippines (preserving their original rate value unaltered)
      db.prepare("UPDATE tutor_profiles SET rate_currency = 'PHP' WHERE LOWER(country) = 'philippines' AND (rate_currency IS NULL OR rate_currency = 'USD')").run();
      db.prepare("UPDATE teacher_applications SET rate_currency = 'PHP' WHERE LOWER(country) = 'philippines' AND (rate_currency IS NULL OR rate_currency = 'USD')").run();
      db.prepare("UPDATE tutor_profiles SET rate_currency = COALESCE(rate_currency, 'USD') WHERE rate_currency IS NULL").run();
      db.prepare("UPDATE teacher_applications SET rate_currency = COALESCE(rate_currency, 'USD') WHERE rate_currency IS NULL").run();
    } catch (e) {
      console.warn('Gmail notification migration notice:', e.message);
    }

    // Ensure 60-day wallet validity, 7-day pre-expiration warning, and forfeiture columns
    try {
      const uCols = db.prepare("PRAGMA table_info(users)").all();
      if (!uCols.some(c => c.name === 'wallet_credited_at')) {
        db.prepare("ALTER TABLE users ADD COLUMN wallet_credited_at DATETIME").run();
      }
      if (!uCols.some(c => c.name === 'wallet_expiry_warned_at')) {
        db.prepare("ALTER TABLE users ADD COLUMN wallet_expiry_warned_at DATETIME").run();
      }
      if (!uCols.some(c => c.name === 'wallet_forfeited_at')) {
        db.prepare("ALTER TABLE users ADD COLUMN wallet_forfeited_at DATETIME").run();
      }
      db.prepare(`
      UPDATE users
      SET wallet_credited_at = CURRENT_TIMESTAMP
      WHERE COALESCE(wallet_balance, 0) > 0 AND wallet_credited_at IS NULL AND wallet_forfeited_at IS NULL
    `).run();

      const trCols = db.prepare("PRAGMA table_info(tutoring_requests)").all();
      if (!trCols.some(c => c.name === 'wallet_refunded_at')) {
        db.prepare("ALTER TABLE tutoring_requests ADD COLUMN wallet_refunded_at DATETIME").run();
      }
      if (!trCols.some(c => c.name === 'wallet_expiry_warned_at')) {
        db.prepare("ALTER TABLE tutoring_requests ADD COLUMN wallet_expiry_warned_at DATETIME").run();
      }
      if (!trCols.some(c => c.name === 'wallet_forfeited_at')) {
        db.prepare("ALTER TABLE tutoring_requests ADD COLUMN wallet_forfeited_at DATETIME").run();
      }
      if (!trCols.some(c => c.name === 'wallet_forfeited_amount')) {
        db.prepare("ALTER TABLE tutoring_requests ADD COLUMN wallet_forfeited_amount REAL DEFAULT 0").run();
      }
      db.prepare(`
      UPDATE tutoring_requests
      SET wallet_refunded_at = COALESCE(updated_at, created_at)
      WHERE status = 'cancelled'
        AND wallet_refunded_at IS NULL
        AND (payment_method != 'subscription' OR (total_amount IS NOT NULL AND total_amount > 0))
    `).run();

      const bsCols = db.prepare("PRAGMA table_info(buddy_sessions)").all();
      const buddyValidityCols = [
        ['student1_refunded_at', 'DATETIME'],
        ['student2_refunded_at', 'DATETIME'],
        ['student1_wallet_expiry_warned_at', 'DATETIME'],
        ['student2_wallet_expiry_warned_at', 'DATETIME'],
        ['student1_wallet_forfeited_at', 'DATETIME'],
        ['student2_wallet_forfeited_at', 'DATETIME'],
        ['student1_wallet_forfeited_amount', 'REAL DEFAULT 0'],
        ['student2_wallet_forfeited_amount', 'REAL DEFAULT 0']
      ];
      for (const [colName, colType] of buddyValidityCols) {
        if (!bsCols.some(c => c.name === colName)) {
          db.prepare(`ALTER TABLE buddy_sessions ADD COLUMN ${colName} ${colType}`).run();
        }
      }
      db.prepare(`
      UPDATE buddy_sessions
      SET student1_refunded_at = COALESCE(cancelled_at, updated_at, created_at)
      WHERE student1_refunded = 1 AND student1_refunded_at IS NULL
    `).run();
      db.prepare(`
      UPDATE buddy_sessions
      SET student2_refunded_at = COALESCE(cancelled_at, updated_at, created_at)
      WHERE student2_refunded = 1 AND student2_refunded_at IS NULL
    `).run();
    } catch (e) {
      console.warn('Wallet validity migration notice:', e.message);
    }

    // Ensure voucher columns on student_subscriptions and seed multi-tier voucher codes
    try {
      const subCols = db.prepare("PRAGMA table_info(student_subscriptions)").all();
      const subVoucherCols = [
        ['voucher_code', 'TEXT'],
        ['discount_percent', 'REAL DEFAULT 0'],
        ['discount_amount', 'REAL DEFAULT 0'],
        ['original_price', 'REAL'],
        ['expired_at', 'DATETIME'],
        ['updated_at', 'DATETIME']
      ];
      for (const [colName, colType] of subVoucherCols) {
        if (!subCols.some(c => c.name === colName)) {
          db.prepare(`ALTER TABLE student_subscriptions ADD COLUMN ${colName} ${colType}`).run();
        }
      }
      try {
        const trCols = db.prepare("PRAGMA table_info(tutoring_requests)").all();
        const addTrCols = [
          ['google_meet_link', 'TEXT'],
          ['google_meet_sent_at', 'DATETIME'],
          ['class_outcome', 'TEXT']
        ];
        for (const [colName, colDef] of addTrCols) {
          if (!trCols.some(c => c.name === colName)) {
            db.prepare(`ALTER TABLE tutoring_requests ADD COLUMN ${colName} ${colDef}`).run();
          }
        }
      } catch (e) { }

      try {
        const bsCols = db.prepare("PRAGMA table_info(buddy_sessions)").all();
        const addBsCol = [
          ['admin_generated', 'INTEGER DEFAULT 0'],
          ['expires_at', 'DATETIME'],
          ['code_used_at', 'DATETIME'],
          ['meeting_link', 'TEXT'],
          ['code_sent_at', 'DATETIME'],
          ['admin_reminder_sent_at', 'DATETIME']
        ];
        for (const [colName, colDef] of addBsCol) {
          if (!bsCols.some(c => c.name === colName)) {
            db.prepare(`ALTER TABLE buddy_sessions ADD COLUMN ${colName} ${colDef}`).run();
          }
        }
      } catch (e) { }

      try {
        db.prepare(`
        DELETE FROM vouchers
        WHERE created_by IS NULL
          AND assigned_student_id IS NULL
          AND COALESCE(used_count, 0) = 0
          AND UPPER(code) IN ('AVIORA5', 'WELCOME5', 'AVIORA10', 'SCHOLAR10', 'AVIORA15', 'AVIORA20')
      `).run();
      } catch (cleanErr) { }
    } catch (e) {
      console.warn('Voucher migration notice:', e.message);
    }

    // Backfill subject_rates for any existing tutor_profiles and teacher_applications that don't have it set yet
    const profiles = db.prepare("SELECT id, subjects, hourly_rate, subject_rates FROM tutor_profiles WHERE subject_rates IS NULL OR subject_rates = ''").all();
    for (const p of profiles) {
      let subs = [];
      try { subs = JSON.parse(p.subjects || '[]'); } catch (_) { subs = []; }
      if (!Array.isArray(subs)) subs = [];
      const baseRate = Number(p.hourly_rate) || 45;
      const rateMap = {};
      subs.forEach(s => { if (s) rateMap[String(s).trim()] = baseRate; });
      db.prepare("UPDATE tutor_profiles SET subject_rates = ? WHERE id = ?").run(JSON.stringify(rateMap), p.id);
    }
    const apps = db.prepare("SELECT id, subjects, hourly_rate, subject_rates FROM teacher_applications WHERE subject_rates IS NULL OR subject_rates = ''").all();
    for (const a of apps) {
      let subs = [];
      try { subs = JSON.parse(a.subjects || '[]'); } catch (_) { subs = []; }
      if (!Array.isArray(subs)) subs = [];
      const baseRate = Number(a.hourly_rate) || 45;
      const rateMap = {};
      subs.forEach(s => { if (s) rateMap[String(s).trim()] = baseRate; });
      db.prepare("UPDATE teacher_applications SET subject_rates = ? WHERE id = ?").run(JSON.stringify(rateMap), a.id);
    }
    const tblRow = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'tutor_occupied_slots'").get();
    if (tblRow && tblRow.sql && tblRow.sql.includes('UNIQUE(tutor_id, day_of_week, time_slot)')) {
      const existingRows = db.prepare("SELECT tutor_id, day_of_week, time_slot, date, reason, created_at FROM tutor_occupied_slots").all();
      db.exec(`
        DROP TABLE tutor_occupied_slots;
        CREATE TABLE tutor_occupied_slots (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          tutor_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          day_of_week TEXT NOT NULL,
          time_slot TEXT NOT NULL,
          date TEXT,
          reason TEXT DEFAULT 'Occupied / Unavailable',
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          UNIQUE(tutor_id, date, day_of_week, time_slot)
        );
        CREATE INDEX IF NOT EXISTS idx_tutor_occupied_tutor ON tutor_occupied_slots(tutor_id);
      `);
      const ins = db.prepare("INSERT OR IGNORE INTO tutor_occupied_slots (tutor_id, day_of_week, time_slot, date, reason, created_at) VALUES (?, ?, ?, ?, ?, ?)");
      for (const r of existingRows) {
        ins.run(r.tutor_id, r.day_of_week, r.time_slot, r.date || null, r.reason || 'Occupied / Unavailable', r.created_at || new Date().toISOString());
      }
    }
    if (false) {
    }
  } catch (e) { }

  // ==========================================
  // ADMIN MODULES SCHEMA & SAFE MIGRATIONS
  // ==========================================
  function safeRecreateTablePreserveColumns(tableName, needsMigrationFn, newTableSql, postCreateIndexSql = '') {
    try {
      const tbl = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?").get(tableName);
      if (!tbl || !tbl.sql || !needsMigrationFn(tbl.sql)) return;
      const cols = db.prepare(`PRAGMA table_info(${tableName})`).all().map(c => c.name);
      if (cols.length === 0) return;
      const tmpName = `${tableName}_migrated_${Date.now()}`;
      const colList = cols.map(c => `"${c}"`).join(', ');
      db.pragma('foreign_keys = OFF');
      try {
        db.transaction(() => {
          db.exec(newTableSql.replace(new RegExp(`CREATE TABLE\\s+${tableName}\\b`, 'i'), `CREATE TABLE ${tmpName}`));
          const newCols = db.prepare(`PRAGMA table_info(${tmpName})`).all().map(c => c.name);
          const sharedCols = cols.filter(c => newCols.includes(c));
          const sharedList = sharedCols.map(c => `"${c}"`).join(', ');
          db.exec(`INSERT INTO ${tmpName} (${sharedList}) SELECT ${sharedList} FROM ${tableName};`);
          db.exec(`DROP TABLE ${tableName};`);
          db.exec(`ALTER TABLE ${tmpName} RENAME TO ${tableName};`);
          if (postCreateIndexSql) db.exec(postCreateIndexSql);
        })();
      } finally {
        db.pragma('foreign_keys = ON');
      }
    } catch (err) {
      console.warn(`Migration notice for ${tableName}:`, err.message);
    }
  }

  // 1. Allow 'employee', 'tutor_applicant' roles & 'restricted' status in users table cleanly
  safeRecreateTablePreserveColumns(
    'users',
    (sql) => !sql.includes("'employee'") || !sql.includes("'restricted'") || !sql.includes("'tutor_applicant'"),
    `CREATE TABLE users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT UNIQUE NOT NULL,
      canonical_email TEXT,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('student', 'teacher', 'tutor', 'tutor_applicant', 'admin', 'employee')),
      phone TEXT,
      avatar_url TEXT,
      country TEXT DEFAULT 'United States',
      wallet_balance REAL DEFAULT 0.00,
      wallet_tutor_id INTEGER REFERENCES users(id),
      trial_used INTEGER DEFAULT 0,
      trial_used_at DATETIME,
      token_version INTEGER DEFAULT 1,
      last_login_at DATETIME,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      status TEXT DEFAULT 'active' CHECK(status IN ('active', 'inactive', 'suspended', 'restricted')),
      auth_provider TEXT DEFAULT 'local',
      oauth_id TEXT,
      is_online INTEGER DEFAULT 0,
      last_active_at DATETIME,
      wallet_credited_at DATETIME,
      wallet_expiry_warned_at DATETIME,
      wallet_forfeited_at DATETIME,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email_nocase ON users(email COLLATE NOCASE);`
  );

  // 1b. Allow 'under_review' and 'under_verification' statuses on teacher_applications cleanly
  safeRecreateTablePreserveColumns(
    'teacher_applications',
    (sql) => !sql.includes("'under_review'"),
    `CREATE TABLE teacher_applications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER UNIQUE NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      headline TEXT,
      highest_degree TEXT,
      institution TEXT,
      graduation_year INTEGER,
      years_experience INTEGER,
      subjects TEXT,
      subject_rates TEXT,
      grade_levels TEXT,
      hourly_rate REAL NOT NULL DEFAULT 40.0,
      rate_currency TEXT DEFAULT 'USD',
      country TEXT DEFAULT 'United States',
      timezone TEXT DEFAULT 'America/New_York',
      bio TEXT,
      teaching_philosophy TEXT,
      credentials_file TEXT,
      credentials_filename TEXT,
      resume_file TEXT,
      resume_filename TEXT,
      diploma_file TEXT,
      diploma_filename TEXT,
      intro_video_file TEXT,
      intro_video_filename TEXT,
      intro_video_duration INTEGER,
      interview_status TEXT DEFAULT 'pending' CHECK(interview_status IN ('pending', 'scheduled', 'completed', 'waived')),
      interview_scheduled_at DATETIME,
      interview_scheduled_iso TEXT,
      interview_notes TEXT,
      interview_room_status TEXT DEFAULT 'closed',
      interview_room_started_at DATETIME,
      interview_reminder_24h_sent_at DATETIME,
      interview_reminder_1h_sent_at DATETIME,
      availability_schedule TEXT,
      status TEXT DEFAULT 'pending' CHECK(status IN ('pending', 'pending_review', 'under_review', 'under_verification', 'approved', 'rejected')),
      admin_notes TEXT,
      reviewed_by INTEGER REFERENCES users(id),
      reviewed_at DATETIME,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE INDEX IF NOT EXISTS idx_teacher_applications_user_id ON teacher_applications(user_id);`
  );

  // Additive auth security, canonical email, and session revocation columns
  try {
    const authCols = db.prepare("PRAGMA table_info(users)").all();
    if (!authCols.some(c => c.name === 'canonical_email')) {
      db.prepare("ALTER TABLE users ADD COLUMN canonical_email TEXT").run();
    }
    if (!authCols.some(c => c.name === 'token_version')) {
      db.prepare("ALTER TABLE users ADD COLUMN token_version INTEGER DEFAULT 1").run();
    }
    if (!authCols.some(c => c.name === 'last_login_at')) {
      db.prepare("ALTER TABLE users ADD COLUMN last_login_at DATETIME").run();
    }
    if (!authCols.some(c => c.name === 'updated_at')) {
      db.prepare("ALTER TABLE users ADD COLUMN updated_at DATETIME").run();
    }
    db.exec(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email_nocase ON users(email COLLATE NOCASE);
      CREATE INDEX IF NOT EXISTS idx_users_canonical_email ON users(canonical_email);
    `);
    db.prepare("UPDATE users SET token_version = 1 WHERE token_version IS NULL").run();
    const missingCanon = db.prepare("SELECT id, email FROM users WHERE canonical_email IS NULL OR canonical_email = ''").all();
    const updCanon = db.prepare("UPDATE users SET canonical_email = ? WHERE id = ?");
    for (const row of missingCanon) {
      if (row.email) updCanon.run(normalizeCanonicalEmail(row.email), row.id);
    }
  } catch (e) {
    console.warn('Users auth columns migration notice:', e.message);
  }

  // 2. Allow expanded workflow statuses in inquiries + add category, priority, internal_notes
  safeRecreateTablePreserveColumns(
    'inquiries',
    (sql) => !sql.includes("'in_progress'") || !sql.includes("'closed'"),
    `CREATE TABLE inquiries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT NOT NULL,
      role TEXT DEFAULT 'Student',
      category TEXT DEFAULT 'General',
      subject TEXT,
      message TEXT NOT NULL,
      status TEXT DEFAULT 'pending' CHECK(status IN ('pending', 'new', 'in_progress', 'responded', 'resolved', 'closed', 'archived')),
      priority TEXT DEFAULT 'normal',
      admin_response TEXT,
      internal_notes TEXT,
      responded_at DATETIME,
      responded_by INTEGER REFERENCES users(id),
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`
  );
  try {
    const inqCols = db.prepare("PRAGMA table_info(inquiries)").all();
    if (inqCols.length > 0) {
      if (!inqCols.some(c => c.name === 'category')) db.prepare("ALTER TABLE inquiries ADD COLUMN category TEXT DEFAULT 'General'").run();
      if (!inqCols.some(c => c.name === 'priority')) db.prepare("ALTER TABLE inquiries ADD COLUMN priority TEXT DEFAULT 'normal'").run();
      if (!inqCols.some(c => c.name === 'internal_notes')) db.prepare("ALTER TABLE inquiries ADD COLUMN internal_notes TEXT").run();
    }
  } catch (e) { }

  // 3. Allow dynamic categories & admin-awarded achievements in student_achievements
  safeRecreateTablePreserveColumns(
    'student_achievements',
    (sql) => sql.includes("CHECK(category IN ('drawing', 'craft'))") || sql.includes("tutor_id INTEGER NOT NULL"),
    `CREATE TABLE student_achievements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tutor_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      student_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      title TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'drawing',
      category_label TEXT NOT NULL DEFAULT 'Drawing & Illustration',
      award TEXT NOT NULL DEFAULT 'Aviora Student Showcase',
      student_name TEXT NOT NULL,
      student_grade TEXT NOT NULL DEFAULT 'Student Scholar',
      student_avatar TEXT NOT NULL DEFAULT '/assets/favicon.png',
      mentor_name TEXT NOT NULL DEFAULT 'Aviora Academic Board',
      mentor_specialty TEXT NOT NULL DEFAULT 'Faculty Mentor',
      summary TEXT NOT NULL,
      reflection TEXT NOT NULL DEFAULT '',
      materials TEXT NOT NULL DEFAULT '',
      image_data TEXT NOT NULL DEFAULT '',
      image_mime TEXT DEFAULT 'image/png',
      image_filename TEXT,
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'approved', 'rejected')),
      admin_notes TEXT,
      criteria_met TEXT,
      source_type TEXT DEFAULT 'tutor_showcase',
      is_featured INTEGER DEFAULT 0,
      supporting_doc_url TEXT,
      supporting_doc_name TEXT,
      reviewed_by INTEGER REFERENCES users(id),
      reviewed_at DATETIME,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE INDEX IF NOT EXISTS idx_student_achievements_status ON student_achievements(status);
     CREATE INDEX IF NOT EXISTS idx_student_achievements_tutor ON student_achievements(tutor_id);`
  );
  try {
    const achCols = db.prepare("PRAGMA table_info(student_achievements)").all();
    if (achCols.length > 0) {
      if (!achCols.some(c => c.name === 'criteria_met')) db.prepare("ALTER TABLE student_achievements ADD COLUMN criteria_met TEXT").run();
      if (!achCols.some(c => c.name === 'source_type')) db.prepare("ALTER TABLE student_achievements ADD COLUMN source_type TEXT DEFAULT 'tutor_showcase'").run();
      if (!achCols.some(c => c.name === 'is_featured')) db.prepare("ALTER TABLE student_achievements ADD COLUMN is_featured INTEGER DEFAULT 0").run();
      if (!achCols.some(c => c.name === 'supporting_doc_url')) db.prepare("ALTER TABLE student_achievements ADD COLUMN supporting_doc_url TEXT").run();
      if (!achCols.some(c => c.name === 'supporting_doc_name')) db.prepare("ALTER TABLE student_achievements ADD COLUMN supporting_doc_name TEXT").run();
    }
  } catch (e) { }

  // 4. Support strict Pending Approval -> Active / Rejected / Expired / Cancelled / Overdue lifecycle on student_subscriptions
  safeRecreateTablePreserveColumns(
    'student_subscriptions',
    (sql) => !sql.includes("'pending_approval'") || !sql.includes("'rejected'") || !sql.includes('approved_at') || sql.includes('expires_at DATETIME NOT NULL'),
    `CREATE TABLE student_subscriptions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      plan_name TEXT NOT NULL,
      plan_key TEXT,
      lessons_total INTEGER NOT NULL,
      lessons_remaining INTEGER NOT NULL,
      price_paid REAL NOT NULL,
      purchase_date DATETIME,
      expires_at DATETIME,
      status TEXT DEFAULT 'pending_approval' CHECK(status IN ('pending_approval', 'pending', 'active', 'rejected', 'expired', 'exhausted', 'cancelled', 'overdue')),
      is_trial INTEGER DEFAULT 0,
      duration_days INTEGER DEFAULT 30,
      voucher_code TEXT,
      discount_percent REAL DEFAULT 0,
      discount_amount REAL DEFAULT 0,
      original_price REAL,
      expired_at DATETIME,
      invoice_id INTEGER,
      payment_id INTEGER,
      approved_by INTEGER REFERENCES users(id),
      approved_at DATETIME,
      rejected_by INTEGER REFERENCES users(id),
      rejected_at DATETIME,
      admin_notes TEXT,
      cancelled_by INTEGER,
      cancellation_reason TEXT,
      cancelled_at DATETIME,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE INDEX IF NOT EXISTS idx_subscriptions_user ON student_subscriptions(user_id);
     CREATE INDEX IF NOT EXISTS idx_subscriptions_user_status ON student_subscriptions(user_id, status);`
  );
  try {
    const subCols2 = db.prepare("PRAGMA table_info(student_subscriptions)").all();
    if (subCols2.length > 0) {
      if (!subCols2.some(c => c.name === 'plan_key')) db.prepare("ALTER TABLE student_subscriptions ADD COLUMN plan_key TEXT").run();
      if (!subCols2.some(c => c.name === 'invoice_id')) db.prepare("ALTER TABLE student_subscriptions ADD COLUMN invoice_id INTEGER").run();
      if (!subCols2.some(c => c.name === 'payment_id')) db.prepare("ALTER TABLE student_subscriptions ADD COLUMN payment_id INTEGER").run();
      if (!subCols2.some(c => c.name === 'duration_days')) db.prepare("ALTER TABLE student_subscriptions ADD COLUMN duration_days INTEGER DEFAULT 30").run();
      if (!subCols2.some(c => c.name === 'approved_by')) db.prepare("ALTER TABLE student_subscriptions ADD COLUMN approved_by INTEGER").run();
      if (!subCols2.some(c => c.name === 'approved_at')) db.prepare("ALTER TABLE student_subscriptions ADD COLUMN approved_at DATETIME").run();
      if (!subCols2.some(c => c.name === 'rejected_by')) db.prepare("ALTER TABLE student_subscriptions ADD COLUMN rejected_by INTEGER").run();
      if (!subCols2.some(c => c.name === 'rejected_at')) db.prepare("ALTER TABLE student_subscriptions ADD COLUMN rejected_at DATETIME").run();
      if (!subCols2.some(c => c.name === 'admin_notes')) db.prepare("ALTER TABLE student_subscriptions ADD COLUMN admin_notes TEXT").run();
      if (!subCols2.some(c => c.name === 'cancelled_by')) db.prepare("ALTER TABLE student_subscriptions ADD COLUMN cancelled_by INTEGER").run();
      if (!subCols2.some(c => c.name === 'cancellation_reason')) db.prepare("ALTER TABLE student_subscriptions ADD COLUMN cancellation_reason TEXT").run();
      if (!subCols2.some(c => c.name === 'cancelled_at')) db.prepare("ALTER TABLE student_subscriptions ADD COLUMN cancelled_at DATETIME").run();
      if (!subCols2.some(c => c.name === 'expiry_reminder_sent_at')) db.prepare("ALTER TABLE student_subscriptions ADD COLUMN expiry_reminder_sent_at DATETIME").run();
      if (!subCols2.some(c => c.name === 'expired_notified_at')) db.prepare("ALTER TABLE student_subscriptions ADD COLUMN expired_notified_at DATETIME").run();

      db.prepare(`
        UPDATE student_subscriptions
        SET approved_at = COALESCE(approved_at, purchase_date, created_at),
            duration_days = COALESCE(duration_days, CASE WHEN COALESCE(is_trial, 0) = 1 OR lessons_total >= 12 THEN 60 ELSE 30 END)
        WHERE status IN ('active', 'expired', 'exhausted')
      `).run();
    }
  } catch (e) { }

  // 5. Notifications campaign tracking column
  try {
    const nCols = db.prepare("PRAGMA table_info(notifications)").all();
    if (nCols.length > 0 && !nCols.some(c => c.name === 'campaign_id')) {
      db.prepare("ALTER TABLE notifications ADD COLUMN campaign_id INTEGER").run();
    }
    if (nCols.length > 0 && !nCols.some(c => c.name === 'read_at')) {
      db.prepare("ALTER TABLE notifications ADD COLUMN read_at DATETIME").run();
    }
  } catch (e) { }

  // 6. Create dedicated Admin Module tables
  db.exec(`
    CREATE TABLE IF NOT EXISTS employees (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER UNIQUE NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      employee_code TEXT UNIQUE NOT NULL,
      department TEXT DEFAULT 'Operations',
      position_title TEXT NOT NULL DEFAULT 'Academic Operations Specialist',
      employee_role TEXT NOT NULL DEFAULT 'staff',
      permissions_json TEXT DEFAULT '[]',
      notes TEXT,
      last_password_reset_at DATETIME,
      created_by INTEGER REFERENCES users(id),
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_employees_user ON employees(user_id);

    CREATE TABLE IF NOT EXISTS admin_activity_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      actor_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      actor_name TEXT,
      actor_email TEXT,
      actor_role TEXT,
      module TEXT NOT NULL,
      action TEXT NOT NULL,
      target_type TEXT,
      target_id TEXT,
      details TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_admin_activity_actor ON admin_activity_logs(actor_id);
    CREATE INDEX IF NOT EXISTS idx_admin_activity_module ON admin_activity_logs(module);

    CREATE TABLE IF NOT EXISTS admin_conversation_states (
      peer_user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      is_archived INTEGER DEFAULT 0,
      archived_by INTEGER REFERENCES users(id),
      archived_at DATETIME,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS student_certifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      certificate_code TEXT UNIQUE NOT NULL,
      student_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      course_title TEXT NOT NULL,
      program_type TEXT DEFAULT 'Course Completion',
      completion_date TEXT,
      issued_at DATETIME,
      issuer_name TEXT DEFAULT 'Aviora Education Academic Board',
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'issued', 'rejected', 'revoked')),
      request_source TEXT DEFAULT 'student' CHECK(request_source IN ('student', 'admin', 'auto')),
      admin_notes TEXT,
      revocation_reason TEXT,
      reviewed_by INTEGER REFERENCES users(id),
      reviewed_at DATETIME,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_certifications_student ON student_certifications(student_id);
    CREATE INDEX IF NOT EXISTS idx_certifications_status ON student_certifications(status);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_certifications_code ON student_certifications(certificate_code);

    CREATE TABLE IF NOT EXISTS admin_announcements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      category TEXT DEFAULT 'announcement',
      target_role TEXT DEFAULT 'all',
      link TEXT DEFAULT '#home',
      status TEXT NOT NULL DEFAULT 'sent' CHECK(status IN ('scheduled', 'sent', 'cancelled')),
      scheduled_for DATETIME,
      sent_at DATETIME,
      target_count INTEGER DEFAULT 0,
      delivered_count INTEGER DEFAULT 0,
      created_by INTEGER REFERENCES users(id),
      created_by_name TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS inquiry_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      inquiry_id INTEGER NOT NULL REFERENCES inquiries(id) ON DELETE CASCADE,
      sender_role TEXT NOT NULL DEFAULT 'admin',
      sender_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      sender_name TEXT NOT NULL,
      message TEXT NOT NULL,
      is_internal INTEGER DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_inquiry_messages_inq ON inquiry_messages(inquiry_id);

    CREATE TABLE IF NOT EXISTS achievement_categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      slug TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      description TEXT,
      criteria TEXT,
      badge_icon TEXT DEFAULT '🏆',
      is_active INTEGER DEFAULT 1,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS subscription_plans (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      plan_key TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      tier_label TEXT,
      description TEXT,
      lessons_count INTEGER NOT NULL DEFAULT 1,
      duration_days INTEGER NOT NULL DEFAULT 30,
      duration_minutes INTEGER NOT NULL DEFAULT 50,
      price_usd REAL NOT NULL DEFAULT 0,
      commission_rate REAL DEFAULT 0.30,
      features_json TEXT DEFAULT '[]',
      is_trial INTEGER DEFAULT 0,
      is_popular INTEGER DEFAULT 0,
      is_suggested INTEGER DEFAULT 0,
      is_active INTEGER DEFAULT 1,
      sort_order INTEGER DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS cancellation_records (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      entity_type TEXT NOT NULL CHECK(entity_type IN ('lesson', 'buddy_session')),
      entity_id INTEGER NOT NULL,
      student_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      cancelled_by INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      actor_role TEXT DEFAULT 'student',
      scheduled_date TEXT,
      scheduled_time TEXT,
      timezone TEXT,
      scheduled_start_utc DATETIME,
      cancellation_deadline_utc DATETIME,
      hours_remaining_at_cancel REAL,
      refund_amount REAL DEFAULT 0,
      refund_type TEXT,
      reason TEXT,
      status TEXT DEFAULT 'confirmed' CHECK(status IN ('confirmed', 'rejected')),
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(entity_type, entity_id)
    );
    CREATE INDEX IF NOT EXISTS idx_cancellation_records_student ON cancellation_records(student_id);
    CREATE INDEX IF NOT EXISTS idx_cancellation_records_entity ON cancellation_records(entity_type, entity_id);

    CREATE INDEX IF NOT EXISTS idx_tutoring_requests_subscription_id ON tutoring_requests(subscription_id);

    CREATE TABLE IF NOT EXISTS subscription_schedules (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      subscription_id INTEGER NOT NULL REFERENCES student_subscriptions(id) ON DELETE CASCADE,
      student_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      tutor_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      lesson_index INTEGER NOT NULL,
      request_id INTEGER REFERENCES tutoring_requests(id) ON DELETE SET NULL,
      subject TEXT,
      day_of_week TEXT,
      day_index INTEGER,
      scheduled_date TEXT NOT NULL,
      scheduled_time TEXT NOT NULL,
      duration_hours REAL DEFAULT 0.833333,
      student_timezone TEXT,
      notes TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(subscription_id, lesson_index)
    );
    CREATE INDEX IF NOT EXISTS idx_sub_schedules_student ON subscription_schedules(student_id, subscription_id);
    CREATE INDEX IF NOT EXISTS idx_sub_schedules_request ON subscription_schedules(request_id);

    CREATE TABLE IF NOT EXISTS schedule_change_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      request_id INTEGER NOT NULL REFERENCES tutoring_requests(id) ON DELETE CASCADE,
      subscription_id INTEGER REFERENCES student_subscriptions(id) ON DELETE SET NULL,
      student_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      changed_by INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      actor_role TEXT DEFAULT 'student',
      old_date TEXT,
      old_time TEXT,
      new_date TEXT,
      new_time TEXT,
      timezone TEXT,
      hours_remaining_before REAL,
      reason TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_schedule_change_logs_req ON schedule_change_logs(request_id);
    CREATE INDEX IF NOT EXISTS idx_schedule_change_logs_student ON schedule_change_logs(student_id);

    CREATE TABLE IF NOT EXISTS virtual_room_transcripts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      request_id INTEGER NOT NULL REFERENCES tutoring_requests(id) ON DELETE CASCADE,
      speaker_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      speaker_name TEXT NOT NULL,
      speaker_role TEXT NOT NULL,
      spoken_text TEXT NOT NULL,
      spoken_at_display TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_vroom_transcripts_req ON virtual_room_transcripts(request_id, id);
    CREATE INDEX IF NOT EXISTS idx_vroom_messages_req ON virtual_room_messages(request_id, id);
    CREATE TABLE IF NOT EXISTS voucher_redemptions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      voucher_id INTEGER NOT NULL REFERENCES vouchers(id) ON DELETE RESTRICT,
      voucher_code TEXT NOT NULL,
      student_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      invoice_id INTEGER REFERENCES invoices(id) ON DELETE SET NULL,
      payment_id INTEGER REFERENCES paypal_payments(id) ON DELETE SET NULL,
      subscription_id INTEGER REFERENCES student_subscriptions(id) ON DELETE SET NULL,
      discount_amount REAL NOT NULL DEFAULT 0,
      currency_code TEXT DEFAULT 'PHP',
      original_amount REAL DEFAULT 0,
      final_amount REAL DEFAULT 0,
      status TEXT DEFAULT 'completed',
      redeemed_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_voucher_redemptions_voucher ON voucher_redemptions(voucher_id);
    CREATE INDEX IF NOT EXISTS idx_voucher_redemptions_student ON voucher_redemptions(student_id);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_voucher_redemptions_invoice ON voucher_redemptions(voucher_id, invoice_id) WHERE invoice_id IS NOT NULL;
  `);

  try {
    const avCols = db.prepare("PRAGMA table_info(user_avatars)").all();
    if (avCols && avCols.length > 0 && !avCols.some(c => c.name === 'blob_url')) {
      db.prepare("ALTER TABLE user_avatars ADD COLUMN blob_url TEXT").run();
    }
    const vrpCols = db.prepare("PRAGMA table_info(virtual_room_participants)").all();
    if (vrpCols && vrpCols.length > 0 && !vrpCols.some(c => c.name === 'in_call')) {
      db.prepare("ALTER TABLE virtual_room_participants ADD COLUMN in_call INTEGER DEFAULT 0").run();
    }
    const vCols = db.prepare("PRAGMA table_info(vouchers)").all();
    if (vCols && vCols.length > 0) {
      const addVCol = (name, def) => {
        if (!vCols.some(c => c.name === name)) {
          db.prepare(`ALTER TABLE vouchers ADD COLUMN ${name} ${def}`).run();
        }
      };
      addVCol('discount_type', "TEXT DEFAULT 'fixed'");
      addVCol('discount_amount', 'REAL NOT NULL DEFAULT 0');
      addVCol('currency_code', "TEXT DEFAULT 'PHP'");
      addVCol('assigned_student_id', 'INTEGER REFERENCES users(id)');
      addVCol('status', "TEXT DEFAULT 'active'");
      addVCol('created_by', 'INTEGER REFERENCES users(id)');
      addVCol('notified_at', 'DATETIME');
      addVCol('updated_at', 'DATETIME');
      try {
        db.prepare(`
          UPDATE vouchers
          SET discount_type = 'percent'
          WHERE COALESCE(discount_percent, 0) > 0
            AND COALESCE(discount_amount, 0) <= 0
            AND (discount_type IS NULL OR discount_type = 'fixed')
        `).run();
        db.prepare(`
          UPDATE vouchers
          SET status = CASE WHEN COALESCE(is_active, 1) = 1 THEN 'active' ELSE 'disabled' END
          WHERE status IS NULL
        `).run();
      } catch (e) { }
    }

    // Global Timezone & Multi-Currency Audit Columns
    db.exec(`
      CREATE TABLE IF NOT EXISTS exchange_rates_cache (
        id INTEGER PRIMARY KEY CHECK(id = 1),
        base_currency TEXT NOT NULL DEFAULT 'USD',
        rates_json TEXT NOT NULL,
        provider TEXT DEFAULT 'open.er-api.com',
        fetched_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        expires_at DATETIME
      );
    `);

    const addColIfMissing = (tableName, colName, colDef) => {
      try {
        const cols = db.prepare(`PRAGMA table_info(${tableName})`).all();
        if (cols && cols.length > 0 && !cols.some(c => c.name === colName)) {
          db.prepare(`ALTER TABLE ${tableName} ADD COLUMN ${colName} ${colDef}`).run();
        }
      } catch (e) { }
    };

    addColIfMissing('users', 'preferred_currency', 'TEXT');
    addColIfMissing('users', 'timezone', 'TEXT');
    addColIfMissing('tutoring_requests', 'scheduled_utc', 'TEXT');
    addColIfMissing('tutoring_requests', 'tutor_timezone', 'TEXT');
    addColIfMissing('tutoring_requests', 'student_timezone', 'TEXT');
    addColIfMissing('invoices', 'original_amount', 'REAL');
    addColIfMissing('invoices', 'original_currency', 'TEXT');
    addColIfMissing('invoices', 'exchange_rate_used', 'REAL');
    addColIfMissing('invoices', 'exchange_rate_timestamp', 'DATETIME');
    addColIfMissing('paypal_payments', 'original_amount', 'REAL');
    addColIfMissing('paypal_payments', 'original_currency', 'TEXT');
    addColIfMissing('paypal_payments', 'exchange_rate_used', 'REAL');
    addColIfMissing('paypal_payments', 'exchange_rate_timestamp', 'DATETIME');
  } catch (e) { }

  // Safe idempotent backfill of existing subscriptions into subscription_schedules
  try {
    const missingSubs = db.prepare(`
      SELECT ss.id, ss.user_id, ss.is_trial, inv.metadata_json
      FROM student_subscriptions ss
      LEFT JOIN invoices inv ON inv.id = ss.invoice_id
      WHERE inv.metadata_json IS NOT NULL
        AND ss.id NOT IN (SELECT DISTINCT subscription_id FROM subscription_schedules)
    `).all();
    if (missingSubs.length > 0) {
      const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
      const insSched = db.prepare(`
        INSERT OR IGNORE INTO subscription_schedules (
          subscription_id, student_id, tutor_id, lesson_index, request_id,
          subject, day_of_week, day_index, scheduled_date, scheduled_time,
          duration_hours, notes
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      const findReq = db.prepare(`
        SELECT id FROM tutoring_requests
        WHERE student_id = ? AND tutor_id = ? AND requested_date = ? AND requested_time = ?
        ORDER BY id DESC LIMIT 1
      `);
      const linkReq = db.prepare('UPDATE tutoring_requests SET subscription_id = ? WHERE id = ? AND subscription_id IS NULL');
      for (const s of missingSubs) {
        try {
          const meta = JSON.parse(s.metadata_json);
          if (!meta || !Array.isArray(meta.lessons) || meta.lessons.length === 0) continue;
          const durHrs = Number(s.is_trial) ? ((Number(meta.duration_minutes) || 25) / 60) : (50 / 60);
          for (let i = 0; i < meta.lessons.length; i++) {
            const l = meta.lessons[i];
            if (!l || !l.tutor_id || !l.scheduled_date || !l.scheduled_time) continue;
            let dayIdx = null;
            let dayName = null;
            const parts = String(l.scheduled_date).split('-').map(Number);
            if (parts.length === 3 && !parts.some(isNaN)) {
              const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
              dayIdx = dt.getUTCDay();
              dayName = DAY_NAMES[dayIdx] || null;
            }
            const reqRow = findReq.get(s.user_id, l.tutor_id, l.scheduled_date, l.scheduled_time);
            if (reqRow && reqRow.id) {
              linkReq.run(s.id, reqRow.id);
            }
            insSched.run(
              s.id,
              s.user_id,
              l.tutor_id,
              Number(l.index) || (i + 1),
              reqRow?.id || null,
              l.subject || 'General Tutoring',
              dayName,
              dayIdx,
              l.scheduled_date,
              l.scheduled_time,
              durHrs,
              meta.notes || null
            );
          }
        } catch (e) { }
      }
    }
  } catch (e) { }
}

function seedData() {
  const adminCheck = db.prepare("SELECT id FROM users WHERE email = 'adminaviorastephanie@gmail.com' OR role = 'admin'").get();
  if (adminCheck) {
    return; // Already seeded
  }

  console.log('Seeding initial Aviora Education database...');
  const salt = bcrypt.genSaltSync(10);
  const adminPasswordHash = bcrypt.hashSync('adminstephanieavioraeducation2026', salt);
  const teacherPasswordHash = bcrypt.hashSync('teacher123', salt);
  const studentPasswordHash = bcrypt.hashSync('student123', salt);

  const insertUser = db.prepare(`
    INSERT INTO users (name, email, password_hash, role, phone, avatar_url, status)
    VALUES (?, ?, ?, ?, ?, ?, 'active')
  `);

  const insertTeacherApp = db.prepare(`
    INSERT INTO teacher_applications (
      user_id, headline, highest_degree, institution, graduation_year,
      years_experience, subjects, grade_levels, hourly_rate, bio,
      teaching_philosophy, credentials_file, credentials_filename,
      availability_schedule, status, admin_notes, reviewed_by, reviewed_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertTutorProfile = db.prepare(`
    INSERT INTO tutor_profiles (
      user_id, application_id, headline, bio, highest_degree,
      institution, years_experience, subjects, grade_levels,
      hourly_rate, rating, reviews_count, total_sessions,
      availability_schedule, is_featured, is_active
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
  `);

  const insertStudentProfile = db.prepare(`
    INSERT INTO student_profiles (user_id, grade_level, school, learning_goals, target_subjects)
    VALUES (?, ?, ?, ?, ?)
  `);

  const insertRequest = db.prepare(`
    INSERT INTO tutoring_requests (
      student_id, tutor_id, subject, grade_level, requested_date,
      requested_time, duration_hours, hourly_rate, total_amount, status, notes
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertReview = db.prepare(`
    INSERT INTO reviews (request_id, student_id, tutor_id, rating, comment)
    VALUES (?, ?, ?, ?, ?)
  `);

  const insertNotification = db.prepare(`
    INSERT INTO notifications (user_id, title, message, type, is_read, link)
    VALUES (?, ?, ?, ?, 0, ?)
  `);

  // 1. Admin
  const adminRes = insertUser.run(
    'Stephanie',
    'adminaviorastephanie@gmail.com',
    adminPasswordHash,
    'admin',
    '+1 (555) 839-2041',
    'https://images.unsplash.com/photo-1573496359142-b8d87734a5a2?auto=format&fit=crop&w=300&q=80'
  );
  const adminId = adminRes.lastInsertRowid;

  // 2. Tutors (Approved)
  const tutorsData = [
    {
      name: 'Dr. Elena Vance',
      email: 'elena.vance@aviora.edu',
      phone: '+1 (555) 234-8901',
      avatar: 'https://images.unsplash.com/photo-1573496359142-b8d87734a5a2?auto=format&fit=crop&w=400&q=80',
      headline: 'Ph.D. in Applied Mathematics | Stanford University',
      degree: 'Ph.D. in Applied Mathematics',
      institution: 'Stanford University',
      gradYear: 2018,
      years: 7,
      subjects: ['Calculus AB/BC', 'Linear Algebra', 'AP Statistics', 'SAT Math'],
      gradeLevels: ['High School', 'College / Undergraduate', 'Advanced Placement'],
      rate: 65,
      rating: 4.95,
      reviewsCount: 38,
      sessions: 142,
      featured: 1,
      bio: 'Former university lecturer with a passion for demystifying abstract mathematics. I break down multivariable calculus and differential equations into clear, visual, intuitive mental models. Over 90% of my AP students achieve a 5.',
      philosophy: 'Mastery stems from intuition before formulas. When students see why a theorem works, memorization becomes effortless.'
    },
    {
      name: 'Prof. Marcus Sterling',
      email: 'marcus.sterling@aviora.edu',
      phone: '+1 (555) 345-6712',
      avatar: 'https://images.unsplash.com/photo-1560250097-0b93528c311a?auto=format&fit=crop&w=400&q=80',
      headline: 'M.S. in Theoretical Physics | MIT',
      degree: 'M.S. in Physics & Quantum Systems',
      institution: 'Massachusetts Institute of Technology',
      gradYear: 2019,
      years: 6,
      subjects: ['Physics Mechanics', 'Electricity & Magnetism', 'AP Physics C', 'Calculus'],
      gradeLevels: ['High School', 'College / Undergraduate'],
      rate: 58,
      rating: 5.0,
      reviewsCount: 42,
      sessions: 168,
      featured: 1,
      bio: 'MIT graduate specializing in making complex physics tangible and thrilling. I focus on real-world mechanics, problem decomposition, and competitive Olympiad preparation.',
      philosophy: 'Physics is the language of reality. Once you learn to look at problems through fundamental principles, answers reveal themselves.'
    },
    {
      name: 'Sarah Lin, M.Ed.',
      email: 'sarah.lin@aviora.edu',
      phone: '+1 (555) 456-7823',
      avatar: 'https://images.unsplash.com/photo-1580894732444-8ecded7900cd?auto=format&fit=crop&w=400&q=80',
      headline: 'Master of Education | Columbia University',
      degree: 'M.Ed. in English Education',
      institution: 'Columbia University',
      gradYear: 2020,
      years: 5,
      subjects: ['AP English Literature', 'SAT/ACT Reading & Writing', 'College Admissions Essays', 'Creative Writing'],
      gradeLevels: ['Middle School', 'High School', 'College / Undergraduate'],
      rate: 48,
      rating: 4.9,
      reviewsCount: 29,
      sessions: 96,
      featured: 1,
      bio: 'Published essayist and seasoned admissions coach. I help students find their authentic voice, craft compelling narratives, and master critical analytical writing.',
      philosophy: 'Writing clearly is thinking clearly. I guide students to structure arguments that resonate with clarity and persuasive elegance.'
    },
    {
      name: 'Dr. Julian Morales',
      email: 'julian.morales@aviora.edu',
      phone: '+1 (555) 567-8934',
      avatar: 'https://images.unsplash.com/photo-1537368910025-700350fe46c7?auto=format&fit=crop&w=400&q=80',
      headline: 'Ph.D. in Organic Chemistry | UC Berkeley',
      degree: 'Ph.D. in Organic Chemistry',
      institution: 'University of California, Berkeley',
      gradYear: 2017,
      years: 8,
      subjects: ['Organic Chemistry I & II', 'General Chemistry', 'MCAT Chemical Sciences', 'Biochemistry'],
      gradeLevels: ['College / Undergraduate', 'Pre-Med / Graduate'],
      rate: 62,
      rating: 4.88,
      reviewsCount: 26,
      sessions: 110,
      featured: 1,
      bio: 'Dedicated organic chemistry specialist with extensive MCAT prep experience. Known for reaction mechanism roadmaps that transform daunting courses into confident As.',
      philosophy: 'Organic chemistry is pattern recognition, not rote memorization. Understanding electron flow makes every mechanism predictable.'
    },
    {
      name: 'Aaliyah Chen',
      email: 'aaliyah.chen@aviora.edu',
      phone: '+1 (555) 678-9045',
      avatar: 'https://images.unsplash.com/photo-1573497019940-1c28c88b4f3e?auto=format&fit=crop&w=400&q=80',
      headline: 'B.S. in Computer Science & AI | Carnegie Mellon',
      degree: 'B.S. in Computer Science',
      institution: 'Carnegie Mellon University',
      gradYear: 2021,
      years: 4,
      subjects: ['Python Programming', 'AP Computer Science A', 'Data Structures & Algorithms', 'Web Development'],
      gradeLevels: ['Middle School', 'High School', 'College / Undergraduate'],
      rate: 52,
      rating: 4.96,
      reviewsCount: 31,
      sessions: 115,
      featured: 1,
      bio: 'Senior Software Engineer and tutor passionate about inspiring young engineers. I teach hands-on algorithmic problem solving, clean code architecture, and modern full-stack development.',
      philosophy: 'Build from day one. Programming is best learned by crafting real projects and analyzing why things work under the hood.'
    },
    {
      name: 'David Rousseau',
      email: 'david.rousseau@aviora.edu',
      phone: '+1 (555) 789-0156',
      avatar: 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?auto=format&fit=crop&w=400&q=80',
      headline: 'M.A. in Linguistics & French Literature | Sorbonne & Oxford',
      degree: 'M.A. in French Literature',
      institution: 'Sorbonne University / Oxford',
      gradYear: 2016,
      years: 9,
      subjects: ['French (Beginner to Fluent)', 'AP French Language', 'Conversational French', 'DELF/DALF Prep'],
      gradeLevels: ['All Levels', 'High School', 'Adult Learners', 'Language Learning'],
      rate: 44,
      rating: 4.92,
      reviewsCount: 22,
      sessions: 88,
      featured: 0,
      bio: 'Native French speaker with dual degrees from Paris and Oxford. Immersive conversational approach blended with structured grammar mastery for rapid fluency.',
      philosophy: 'Language is culture and connection. Speaking with confidence begins in a supportive, pressure-free environment.'
    }
  ];

  const defaultSchedule = JSON.stringify({
    Monday: ['09:00 - 11:00', '14:00 - 17:00'],
    Tuesday: ['10:00 - 13:00', '15:00 - 18:00'],
    Wednesday: ['09:00 - 12:00', '14:00 - 17:00'],
    Thursday: ['13:00 - 18:00'],
    Friday: ['09:00 - 14:00'],
    Saturday: ['10:00 - 15:00']
  });

  const createdTutorUserIds = [];

  for (const t of tutorsData) {
    const userRes = insertUser.run(
      t.name,
      t.email,
      teacherPasswordHash,
      'teacher',
      t.phone,
      t.avatar
    );
    const userId = userRes.lastInsertRowid;
    createdTutorUserIds.push({ id: userId, name: t.name, rate: t.rate, subjects: t.subjects });

    const appRes = insertTeacherApp.run(
      userId,
      t.headline,
      t.degree,
      t.institution,
      t.gradYear,
      t.years,
      JSON.stringify(t.subjects),
      JSON.stringify(t.gradeLevels),
      t.rate,
      t.bio,
      t.philosophy,
      'credential_verified_sample.pdf',
      'Official_Degree_Verification.pdf',
      defaultSchedule,
      'approved',
      'Verified academic credentials, excellent portfolio and background check cleared.',
      adminId,
      new Date().toISOString()
    );

    insertTutorProfile.run(
      userId,
      appRes.lastInsertRowid,
      t.headline,
      t.bio,
      t.degree,
      t.institution,
      t.years,
      JSON.stringify(t.subjects),
      JSON.stringify(t.gradeLevels),
      t.rate,
      t.rating,
      t.reviewsCount,
      t.sessions,
      defaultSchedule,
      t.featured
    );
  }

  // 3. Pending Teacher Applicants (so the admin can test Review / Approve / Reject immediately!)
  const pendingApplicants = [
    {
      name: 'Robert Chen, M.S.',
      email: 'robert.chen.apply@gmail.com',
      phone: '+1 (555) 890-1234',
      avatar: 'https://images.unsplash.com/photo-1500648767791-00dcc994a43e?auto=format&fit=crop&w=400&q=80',
      headline: 'M.S. in Astrophysics | Caltech',
      degree: 'M.S. in Astrophysics',
      institution: 'California Institute of Technology',
      gradYear: 2022,
      years: 3,
      subjects: ['Physics Mechanics', 'AP Physics C', 'Astronomy', 'Algebra II'],
      gradeLevels: ['High School', 'College / Undergraduate'],
      rate: 55,
      bio: 'Research fellow at Caltech passionate about astrophysics, celestial mechanics, and high school physics coaching.',
      philosophy: 'Inspire curiosity first. When students connect with how the universe works, hard calculations become a fascinating puzzle.'
    },
    {
      name: 'Emily Watson, B.A.',
      email: 'emily.watson.apply@gmail.com',
      phone: '+1 (555) 901-2345',
      avatar: 'https://images.unsplash.com/photo-1544005313-94ddf0286df2?auto=format&fit=crop&w=400&q=80',
      headline: 'B.A. in History & Government | Harvard University',
      degree: 'B.A. in History and Government',
      institution: 'Harvard University',
      gradYear: 2023,
      years: 2,
      subjects: ['AP US History', 'AP European History', 'World History', 'Government & Politics'],
      gradeLevels: ['Middle School', 'High School'],
      rate: 45,
      bio: 'Harvard honors graduate with a focus on historical document analysis, DBQ essay mastery, and critical debate.',
      philosophy: 'History is not a list of dates; it is the study of human decisions, motivations, and patterns.'
    }
  ];

  for (const p of pendingApplicants) {
    const userRes = insertUser.run(
      p.name,
      p.email,
      teacherPasswordHash,
      'teacher',
      p.phone,
      p.avatar
    );
    const userId = userRes.lastInsertRowid;

    insertTeacherApp.run(
      userId,
      p.headline,
      p.degree,
      p.institution,
      p.gradYear,
      p.years,
      JSON.stringify(p.subjects),
      JSON.stringify(p.gradeLevels),
      p.rate,
      p.bio,
      p.philosophy,
      'applicant_diploma.pdf',
      `${p.name.replace(/[^a-zA-Z]/g, '_')}_Harvard_Caltech_Diploma.pdf`,
      defaultSchedule,
      'pending',
      null,
      null,
      null
    );

    insertNotification.run(
      adminId,
      'New Teacher Application Received',
      `${p.name} submitted an application to become an Aviora tutor in ${p.subjects.join(', ')}.`,
      'application',
      '/admin.html'
    );
  }

  // 4. Sample Students
  const studentsData = [
    {
      name: 'Lucas Taylor',
      email: 'student@aviora.edu', // Easy default demo student!
      phone: '+1 (555) 111-2233',
      avatar: 'https://images.unsplash.com/photo-1539571696357-5a69c17a67c6?auto=format&fit=crop&w=400&q=80',
      grade: 'Grade 11 - High School',
      school: 'Westlake Academic High',
      goals: 'Score 5 on AP Calculus BC and 1550+ on SAT Math for engineering college applications.',
      targetSubjects: 'Calculus AB/BC, SAT Math, Physics'
    },
    {
      name: 'Sophia Martinez',
      email: 'sophia.martinez@gmail.com',
      phone: '+1 (555) 222-3344',
      avatar: 'https://images.unsplash.com/photo-1517841905240-472988babdf9?auto=format&fit=crop&w=400&q=80',
      grade: 'College Sophomore',
      school: 'Northwestern University',
      goals: 'Excel in Organic Chemistry II and prepare for MCAT Chemical Foundations section.',
      targetSubjects: 'Organic Chemistry I & II, Biochemistry'
    },
    {
      name: 'Maya Patel',
      email: 'maya.patel@gmail.com',
      phone: '+1 (555) 333-4455',
      avatar: 'https://images.unsplash.com/photo-1494790108377-be9c29b29330?auto=format&fit=crop&w=400&q=80',
      grade: 'Grade 10 - High School',
      school: 'St. Claire Academy',
      goals: 'Build strong fundamentals in Python and prepare for AP Computer Science A exam.',
      targetSubjects: 'Python Programming, AP Computer Science A'
    }
  ];

  const studentUserIds = [];
  for (const s of studentsData) {
    const userRes = insertUser.run(
      s.name,
      s.email,
      studentPasswordHash,
      'student',
      s.phone,
      s.avatar
    );
    const userId = userRes.lastInsertRowid;
    studentUserIds.push(userId);

    insertStudentProfile.run(userId, s.grade, s.school, s.goals, s.targetSubjects);
  }

  // 5. Tutoring Requests & Sessions
  // Lucas -> Elena Vance (Calculus)
  const req1 = insertRequest.run(
    studentUserIds[0],
    createdTutorUserIds[0].id,
    'Calculus AB/BC',
    'Grade 11 - High School',
    '2026-10-22',
    '15:00 - 16:30',
    1.5,
    65,
    97.5,
    'accepted',
    'Preparing for derivatives of inverse trigonometric functions and optimization problems.'
  );

  // Lucas -> Marcus Sterling (Physics)
  insertRequest.run(
    studentUserIds[0],
    createdTutorUserIds[1].id,
    'Physics Mechanics',
    'Grade 11 - High School',
    '2026-10-24',
    '16:00 - 17:00',
    1.0,
    58,
    58.0,
    'pending',
    'Would like guidance on rotational dynamics and angular momentum problem sets.'
  );

  // Sophia -> Julian Morales (Organic Chemistry) - Completed session
  const req3 = insertRequest.run(
    studentUserIds[1],
    createdTutorUserIds[3].id,
    'Organic Chemistry I & II',
    'College Sophomore',
    '2026-10-15',
    '14:00 - 16:00',
    2.0,
    62,
    124.0,
    'completed',
    'Need intensive review on electrophilic aromatic substitution mechanisms.'
  );

  // Maya -> Aaliyah Chen (Python) - Accepted session
  insertRequest.run(
    studentUserIds[2],
    createdTutorUserIds[4].id,
    'Python Programming',
    'Grade 10 - High School',
    '2026-10-23',
    '17:00 - 18:30',
    1.5,
    52,
    78.0,
    'accepted',
    'Working on recursive functions and binary search algorithms for my school project.'
  );

  // 6. Verified Student Reviews
  insertReview.run(
    req3.lastInsertRowid,
    studentUserIds[1],
    createdTutorUserIds[3].id,
    5,
    'Dr. Morales was phenomenal! In two hours, he made aromatic substitutions crystal clear after weeks of feeling lost in lecture. Highest recommendation!'
  );

  insertReview.run(
    null,
    studentUserIds[0],
    createdTutorUserIds[0].id,
    5,
    'Dr. Elena Vance is an exceptional tutor. Her step-by-step visual breakdowns helped me boost my test score from a 78% to a 96% in just one month.'
  );

  insertReview.run(
    null,
    studentUserIds[2],
    createdTutorUserIds[4].id,
    5,
    'Aaliyah makes coding so intuitive and fun. Her industry experience really shows through in how she explains data structures.'
  );

  insertReview.run(
    null,
    studentUserIds[0],
    createdTutorUserIds[1].id,
    5,
    'Prof. Sterling explained rotational inertia better than my school textbook ever could. Truly world-class instruction.'
  );

  // 7. Seed Notifications
  insertNotification.run(
    studentUserIds[0],
    'Session Confirmed with Dr. Elena Vance',
    'Your upcoming session on Calculus AB/BC is scheduled for Oct 22, 2026 at 15:00.',
    'session',
    '#student-requests'
  );

  insertNotification.run(
    createdTutorUserIds[1].id,
    'New Tutoring Request',
    'Lucas Taylor requested a Physics Mechanics session for Oct 24, 2026.',
    'request',
    '#teacher-requests'
  );

  console.log('Database seeded successfully with realistic data!');
}

initSchema();
seedData();
restoreMissingCoreAccounts();

// Ensure demo student has an active subscription if none exists
try {
  const student = db.prepare("SELECT id FROM users WHERE email = 'student@aviora.edu'").get();
  if (student) {
    const existingSub = db.prepare("SELECT id FROM student_subscriptions WHERE user_id = ?").get(student.id);
    if (!existingSub) {
      db.prepare(`
        INSERT INTO student_subscriptions (
          user_id, plan_name, lessons_total, lessons_remaining, price_paid,
          purchase_date, expires_at, status, is_trial
        ) VALUES (
          ?, '8 Lessons Monthly', 8, 5, 399.00,
          datetime('now', '-2 days'), datetime('now', '+28 days'), 'active', 0
        )
      `).run(student.id);
    }
  }
} catch (e) {
  console.warn('Subscription seed note:', e.message);
}

// Ensure strictly one admin account exists across the entire system (adminaviorastephanie@gmail.com)
function ensureAdminAccount(customPassword) {
  try {
    const email = 'adminaviorastephanie@gmail.com';
    const passwordToHash = customPassword || 'adminstephanieavioraeducation2026';
    const salt = bcrypt.genSaltSync(10);
    const passwordHash = bcrypt.hashSync(passwordToHash, salt);

    let stephanie = db.prepare('SELECT * FROM users WHERE LOWER(email) = LOWER(?)').get(email);

    if (!stephanie) {
      // Check if legacy admin exists (e.g. admin@aviora.edu or any admin) to preserve row and relations
      const legacyAdmin = db.prepare("SELECT * FROM users WHERE email = 'admin@aviora.edu' OR role = 'admin' ORDER BY id ASC LIMIT 1").get();
      if (legacyAdmin) {
        db.prepare(`
          UPDATE users
          SET name = 'Stephanie',
              email = ?,
              password_hash = ?,
              role = 'admin',
              phone = COALESCE(phone, '+1 (555) 839-2041'),
              avatar_url = COALESCE(NULLIF(avatar_url, ''), 'https://images.unsplash.com/photo-1573496359142-b8d87734a5a2?auto=format&fit=crop&w=300&q=80'),
              status = 'active'
          WHERE id = ?
        `).run(email, passwordHash, legacyAdmin.id);
        stephanie = db.prepare('SELECT * FROM users WHERE id = ?').get(legacyAdmin.id);
      } else {
        const res = db.prepare(`
          INSERT INTO users (name, email, password_hash, role, phone, avatar_url, status)
          VALUES ('Stephanie', ?, ?, 'admin', '+1 (555) 839-2041', 'https://images.unsplash.com/photo-1573496359142-b8d87734a5a2?auto=format&fit=crop&w=300&q=80', 'active')
        `).run(email, passwordHash);
        stephanie = db.prepare('SELECT * FROM users WHERE id = ?').get(res.lastInsertRowid);
      }
    } else {
      if (!stephanie.password_hash || customPassword || stephanie.role !== 'admin') {
        const nextHash = (!stephanie.password_hash || customPassword) ? passwordHash : stephanie.password_hash;
        db.prepare("UPDATE users SET password_hash = ?, role = 'admin', name = COALESCE(NULLIF(name, ''), 'Stephanie') WHERE id = ?").run(nextHash, stephanie.id);
        stephanie = db.prepare('SELECT * FROM users WHERE id = ?').get(stephanie.id);
      }
    }

    const adminId = stephanie.id;

    // Enforce strictly ONLY ONE admin account across the entire system
    const otherAdmins = db.prepare('SELECT id, email FROM users WHERE role = ? AND id != ?').all('admin', adminId);
    for (const old of otherAdmins) {
      try { db.prepare('UPDATE teacher_applications SET reviewed_by = ? WHERE reviewed_by = ?').run(adminId, old.id); } catch (e) { }
      try { db.prepare('UPDATE notifications SET user_id = ? WHERE user_id = ?').run(adminId, old.id); } catch (e) { }
      try { db.prepare('UPDATE messages SET sender_id = ? WHERE sender_id = ?').run(adminId, old.id); } catch (e) { }
      try { db.prepare('UPDATE messages SET receiver_id = ? WHERE receiver_id = ?').run(adminId, old.id); } catch (e) { }
      try { db.prepare('DELETE FROM user_preferences WHERE user_id = ?').run(old.id); } catch (e) { }
      try { db.prepare('DELETE FROM users WHERE id = ?').run(old.id); } catch (e) { }
    }

    // Also remove any remaining legacy admin@aviora.edu accounts if ID is different
    const legacyStray = db.prepare("SELECT id FROM users WHERE email = 'admin@aviora.edu' AND id != ?").all(adminId);
    for (const stray of legacyStray) {
      try { db.prepare('DELETE FROM user_preferences WHERE user_id = ?').run(stray.id); } catch (e) { }
      try { db.prepare('DELETE FROM users WHERE id = ?').run(stray.id); } catch (e) { }
    }

    // Ensure default appearance theme (light mode) and default language (en-US) for admin account
    const existingPrefs = db.prepare('SELECT * FROM user_preferences WHERE user_id = ?').get(adminId);
    if (!existingPrefs) {
      db.prepare(`
        INSERT INTO user_preferences (user_id, theme, language, font_size, timezone, country, notif_website, notif_gmail, notif_security_emails, notif_announcements, notif_transactions, notif_lessons, notif_calendar, notif_messages, notif_reports)
        VALUES (?, 'light', 'en-US', 'normal', 'America/New_York', 'United States', 1, 1, 1, 1, 1, 1, 1, 1, 0)
      `).run(adminId);
    }

    // Ensure welcome notification for admin
    const notif = db.prepare('SELECT id FROM notifications WHERE user_id = ?').get(adminId);
    if (!notif) {
      try {
        db.prepare(`
          INSERT INTO notifications (user_id, title, message, type, is_read, link)
          VALUES (?, 'Welcome Administrator', 'Your administrator portal is ready. Review tutor applications, oversee academic programs, and manage platform configurations.', 'system', 0, '#admin-portal')
        `).run(adminId);
      } catch (e) { }
    }

    return stephanie;
  } catch (err) {
    console.error('Error ensuring admin account:', err);
  }
}

// Ensure Krystel Comia account and all associated actions & data exist in database
function ensureKrystelAccount(customPassword) {
  try {
    const email = 'comiakrystel65@gmail.com';
    let user = db.prepare('SELECT * FROM users WHERE LOWER(email) = LOWER(?)').get(email);

    const passwordToHash = customPassword || 'Krystel123._';
    const salt = bcrypt.genSaltSync(10);
    const passwordHash = bcrypt.hashSync(passwordToHash, salt);

    if (!user) {
      const res = db.prepare(`
        INSERT INTO users (name, email, password_hash, role, phone, avatar_url, status)
        VALUES (?, ?, ?, 'student', ?, ?, 'active')
      `).run(
        'Krystel Comia',
        email,
        passwordHash,
        '+1 (555) 382-9014',
        'https://images.unsplash.com/photo-1494790108377-be9c29b29330?auto=format&fit=crop&w=300&q=80'
      );
      user = db.prepare('SELECT * FROM users WHERE id = ?').get(res.lastInsertRowid);
    } else {
      if (!user.password_hash || customPassword) {
        const nextHash = (!user.password_hash || customPassword) ? passwordHash : user.password_hash;
        db.prepare("UPDATE users SET password_hash = ? WHERE id = ?").run(nextHash, user.id);
        user.password_hash = nextHash;
      }
    }

    const userId = user.id;

    // 1. Ensure student profile
    const profile = db.prepare('SELECT id FROM student_profiles WHERE user_id = ?').get(userId);
    if (!profile) {
      db.prepare(`
        INSERT INTO student_profiles (user_id, grade_level, school, learning_goals, target_subjects)
        VALUES (?, 'Grade 11 - High School', 'Westlake High School', 'Master AP Calculus BC & Advanced Physics Mechanics, achieve top percentiles in SAT/ACT.', 'Calculus BC, Physics Mechanics, Chemistry, Computer Science')
      `).run(userId);
    }

    // 2. Ensure active subscription
    const sub = db.prepare('SELECT id FROM student_subscriptions WHERE user_id = ?').get(userId);
    if (!sub) {
      db.prepare(`
        INSERT INTO student_subscriptions (
          user_id, plan_name, lessons_total, lessons_remaining, price_paid,
          purchase_date, expires_at, status, is_trial
        ) VALUES (
          ?, '8 Lessons Monthly', 8, 6, 399.00,
          datetime('now', '-3 days'), datetime('now', '+27 days'), 'active', 0
        )
      `).run(userId);
    }

    // 3. Ensure tutoring requests
    const elena = db.prepare("SELECT id FROM users WHERE email = 'elena.vance@aviora.edu'").get();
    const marcus = db.prepare("SELECT id FROM users WHERE email = 'marcus.sterling@aviora.edu'").get();

    const existingReq = db.prepare('SELECT id FROM tutoring_requests WHERE student_id = ?').all(userId);
    if (existingReq.length === 0 && elena && marcus) {
      // Upcoming confirmed session
      db.prepare(`
        INSERT INTO tutoring_requests (
          student_id, tutor_id, subject, grade_level, requested_date,
          requested_time, duration_hours, hourly_rate, total_amount, status, notes, tutor_response_note
        ) VALUES (
          ?, ?, 'Calculus BC', 'Grade 11 - High School', '2026-11-10',
          '14:00', 1.0, 65.0, 65.0, 'accepted',
          'Integration by parts and Taylor series expansions.',
          'I have prepared diagnostic worksheets and step-by-step problem sets for our session.'
        )
      `).run(userId, elena.id);

      // Pending session
      db.prepare(`
        INSERT INTO tutoring_requests (
          student_id, tutor_id, subject, grade_level, requested_date,
          requested_time, duration_hours, hourly_rate, total_amount, status, notes
        ) VALUES (
          ?, ?, 'Physics Mechanics', 'Grade 11 - High School', '2026-11-12',
          '16:00', 1.0, 75.0, 75.0, 'pending',
          'Rotational dynamics and angular momentum review.'
        )
      `).run(userId, marcus.id);

      // Completed session
      const compRes = db.prepare(`
        INSERT INTO tutoring_requests (
          student_id, tutor_id, subject, grade_level, requested_date,
          requested_time, duration_hours, hourly_rate, total_amount, status, notes, tutor_response_note
        ) VALUES (
          ?, ?, 'Calculus BC', 'Grade 11 - High School', '2026-10-18',
          '15:00', 1.0, 65.0, 65.0, 'completed',
          'Limits and continuity foundational review.',
          'Great session! Krystel demonstrated strong algebraic fundamentals.'
        )
      `).run(userId, elena.id);

      // Review for completed session
      db.prepare(`
        INSERT INTO reviews (request_id, student_id, tutor_id, rating, comment)
        VALUES (?, ?, ?, 5, 'Dr. Vance is phenomenal! She explained epsilon-delta proofs and Taylor series with absolute clarity.')
      `).run(compRes.lastInsertRowid, userId, elena.id);
    }

    // 4. Ensure conversation messages
    if (elena) {
      const msg = db.prepare('SELECT id FROM messages WHERE (sender_id = ? AND receiver_id = ?) OR (sender_id = ? AND receiver_id = ?)').get(elena.id, userId, userId, elena.id);
      if (!msg) {
        db.prepare(`
          INSERT INTO messages (sender_id, receiver_id, sender_name, sender_email, subject, content, is_read)
          VALUES (?, ?, 'Dr. Elena Vance', 'elena.vance@aviora.edu', 'Welcome to Calculus BC!', 'Hi Krystel, welcome to Aviora Education! I am looking forward to our Calculus BC session. Feel free to message me with any specific questions or textbooks you are using.', 1)
        `).run(elena.id, userId);

        db.prepare(`
          INSERT INTO messages (sender_id, receiver_id, sender_name, sender_email, subject, content, is_read)
          VALUES (?, ?, 'Krystel Comia', 'comiakrystel65@gmail.com', 'Re: Welcome to Calculus BC!', 'Thank you, Dr. Vance! I will have my questions ready on Taylor series and parametric curves.', 1)
        `).run(userId, elena.id);
      }
    }

    // 5. Ensure welcome notification
    const notif = db.prepare('SELECT id FROM notifications WHERE user_id = ?').get(userId);
    if (!notif) {
      db.prepare(`
        INSERT INTO notifications (user_id, title, message, type, is_read, link)
        VALUES (?, 'Welcome to Aviora Education', 'Your student account is active. Manage your tutoring schedule, review past classes, and track your learning milestones on your dashboard.', 'success', 0, '#student-portal')
      `).run(userId);
    }

    // 6. Ensure default preferences
    getUserPreferences(userId);

    return user;
  } catch (err) {
    console.error('Error ensuring Krystel account:', err);
  }
}

// Ensure Joshua Garcia account and all associated actions & data exist permanently in database
function ensureJoshuaAccount(customPassword) {
  try {
    const email = 'joshuagarcia@gmail.com';
    let user = db.prepare('SELECT * FROM users WHERE LOWER(email) = LOWER(?)').get(email);

    const defaultJoshuaAvatar = 'https://images.unsplash.com/photo-1500648767791-00dcc994a43e?auto=format&fit=crop&w=300&q=80';
    const passwordToHash = customPassword || 'Joshua123_';
    const salt = bcrypt.genSaltSync(10);
    const passwordHash = bcrypt.hashSync(passwordToHash, salt);

    if (!user) {
      const res = db.prepare(`
        INSERT INTO users (name, email, password_hash, role, phone, avatar_url, country, status)
        VALUES (?, ?, ?, 'teacher', ?, ?, 'Philippines', 'active')
      `).run(
        'Joshua Garcia',
        email,
        passwordHash,
        '+1 (555) 234-5678',
        defaultJoshuaAvatar
      );
      user = db.prepare('SELECT * FROM users WHERE id = ?').get(res.lastInsertRowid);
    } else {
      if (!user.password_hash || customPassword) {
        const nextHash = (!user.password_hash || customPassword) ? passwordHash : user.password_hash;
        db.prepare("UPDATE users SET password_hash = ? WHERE id = ?").run(nextHash, user.id);
        user.password_hash = nextHash;
      }
      // If user still has the old default woman avatar or no avatar AND no custom uploaded avatar exists, update to Joshua default
      const hasCustomAvatar = db.prepare('SELECT user_id FROM user_avatars WHERE user_id = ?').get(user.id);
      if (!hasCustomAvatar && (!user.avatar_url || user.avatar_url === 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=300&q=80')) {
        db.prepare("UPDATE users SET avatar_url = ? WHERE id = ?").run(defaultJoshuaAvatar, user.id);
        user.avatar_url = defaultJoshuaAvatar;
      }
    }

    const userId = user.id;

    // 1. Ensure teacher application is APPROVED
    const defaultSchedule = JSON.stringify({
      monday: { available: true, start: '09:00', end: '17:00' },
      tuesday: { available: true, start: '09:00', end: '17:00' },
      wednesday: { available: true, start: '09:00', end: '17:00' },
      thursday: { available: true, start: '09:00', end: '17:00' },
      friday: { available: true, start: '09:00', end: '17:00' }
    });

    const defaultSubjects = JSON.stringify(['Mathematics', 'Algebra']);
    const defaultSubjectRates = JSON.stringify({ Mathematics: 45, Algebra: 45 });

    let app = db.prepare('SELECT id, subjects, subject_rates, hourly_rate FROM teacher_applications WHERE user_id = ?').get(userId);
    if (!app) {
      const appRes = db.prepare(`
        INSERT INTO teacher_applications (
          user_id, headline, highest_degree, institution, graduation_year,
          years_experience, subjects, subject_rates, grade_levels, hourly_rate, bio, teaching_philosophy,
          resume_file, resume_filename, diploma_file, diploma_filename, credentials_file, credentials_filename,
          availability_schedule, status, interview_status, reviewed_by, reviewed_at
        ) VALUES (
          ?, 'Mathematics & Calculus Specialist', 'Bachelor of Science in Education',
          'University of California, Berkeley', 2021, 3, ?, ?,
          ?, 45.0,
          'Dedicated mathematics educator passionate about guiding students through algebra, geometry, and calculus with interactive problem solving.',
          'Inspiring student curiosity through real-world applications and intuitive conceptual frameworks.',
          'credential_verified_sample.pdf', 'Joshua_Garcia_Resume.pdf',
          'applicant_diploma.pdf', 'UC_Berkeley_Diploma.pdf',
          'credential_verified_sample.pdf', 'Joshua_Garcia_Resume.pdf',
          ?, 'approved', 'completed', 1, CURRENT_TIMESTAMP
        )
      `).run(userId, defaultSubjects, defaultSubjectRates, JSON.stringify(['Grade 9-12', 'College Prep']), defaultSchedule);
      app = { id: appRes.lastInsertRowid };
    } else {
      db.prepare(`
        UPDATE teacher_applications
        SET headline = COALESCE(NULLIF(headline, ''), 'Mathematics & Calculus Specialist'),
            highest_degree = COALESCE(NULLIF(highest_degree, ''), 'Bachelor of Science in Education'),
            institution = COALESCE(NULLIF(institution, ''), 'University of California, Berkeley'),
            graduation_year = COALESCE(graduation_year, 2021),
            years_experience = COALESCE(years_experience, 3),
            subjects = CASE WHEN subjects IS NULL OR subjects = '' OR subjects = '[]' THEN ? ELSE subjects END,
            subject_rates = CASE WHEN subject_rates IS NULL OR subject_rates = '' OR subject_rates = '{}' THEN ? ELSE subject_rates END,
            grade_levels = CASE WHEN grade_levels IS NULL OR grade_levels = '' OR grade_levels = '[]' THEN ? ELSE grade_levels END,
            hourly_rate = COALESCE(hourly_rate, 45.0),
            resume_file = COALESCE(resume_file, 'credential_verified_sample.pdf'),
            resume_filename = COALESCE(resume_filename, 'Joshua_Garcia_Resume.pdf'),
            diploma_file = COALESCE(diploma_file, 'applicant_diploma.pdf'),
            diploma_filename = COALESCE(diploma_filename, 'UC_Berkeley_Diploma.pdf'),
            credentials_file = COALESCE(credentials_file, 'credential_verified_sample.pdf'),
            credentials_filename = COALESCE(credentials_filename, 'Joshua_Garcia_Resume.pdf'),
            availability_schedule = CASE 
              WHEN availability_schedule IS NULL OR availability_schedule = '' OR availability_schedule = '{}' 
              THEN ? 
              ELSE availability_schedule 
            END,
            status = COALESCE(NULLIF(status, ''), 'approved'),
            interview_status = COALESCE(NULLIF(interview_status, ''), 'completed'),
            reviewed_by = COALESCE(reviewed_by, 1),
            reviewed_at = COALESCE(reviewed_at, CURRENT_TIMESTAMP)
        WHERE user_id = ?
      `).run(defaultSubjects, defaultSubjectRates, JSON.stringify(['Grade 9-12', 'College Prep']), defaultSchedule, userId);
    }

    const appId = app.id;

    // 2. Ensure tutor profile is ACTIVE and APPROVED
    const profile = db.prepare('SELECT id FROM tutor_profiles WHERE user_id = ?').get(userId);
    if (!profile) {
      db.prepare(`
        INSERT INTO tutor_profiles (
          user_id, application_id, headline, bio, highest_degree, institution, years_experience,
          subjects, subject_rates, grade_levels, hourly_rate, availability_schedule, is_featured, is_active, rating, reviews_count, total_sessions
        ) VALUES (
          ?, ?, 'Mathematics & Calculus Specialist',
          'Dedicated mathematics educator passionate about guiding students through algebra, geometry, and calculus with interactive problem solving.',
          'Bachelor of Science in Education', 'University of California, Berkeley', 3,
          ?, ?, ?, 45.0, ?, 0, 1, 5.0, 0, 0
        )
      `).run(userId, appId, defaultSubjects, defaultSubjectRates, JSON.stringify(['Grade 9-12', 'College Prep']), defaultSchedule);
    } else {
      db.prepare(`
        UPDATE tutor_profiles 
        SET application_id = COALESCE(application_id, ?),
            headline = COALESCE(NULLIF(headline, ''), 'Mathematics & Calculus Specialist'),
            bio = COALESCE(NULLIF(bio, ''), 'Dedicated mathematics educator passionate about guiding students through algebra, geometry, and calculus with interactive problem solving.'),
            highest_degree = COALESCE(NULLIF(highest_degree, ''), 'Bachelor of Science in Education'),
            institution = COALESCE(NULLIF(institution, ''), 'University of California, Berkeley'),
            years_experience = COALESCE(years_experience, 3),
            subjects = CASE WHEN subjects IS NULL OR subjects = '' OR subjects = '[]' THEN ? ELSE subjects END,
            subject_rates = CASE WHEN subject_rates IS NULL OR subject_rates = '' OR subject_rates = '{}' THEN ? ELSE subject_rates END,
            grade_levels = CASE WHEN grade_levels IS NULL OR grade_levels = '' OR grade_levels = '[]' THEN ? ELSE grade_levels END,
            hourly_rate = COALESCE(hourly_rate, 45.0),
            availability_schedule = CASE 
              WHEN availability_schedule IS NULL OR availability_schedule = '' OR availability_schedule = '{}' 
              THEN ? 
              ELSE availability_schedule 
            END,
            is_active = COALESCE(is_active, 1)
        WHERE user_id = ?
      `).run(appId, defaultSubjects, defaultSubjectRates, JSON.stringify(['Grade 9-12', 'College Prep']), defaultSchedule, userId);
    }

    db.prepare("UPDATE tutor_profiles SET avatar_url = COALESCE(avatar_url, ?) WHERE user_id = ?").run(user.avatar_url || defaultJoshuaAvatar, userId);

    // 3. Ensure approved welcome notification for Joshua
    const existingNotif = db.prepare("SELECT id FROM notifications WHERE user_id = ? AND title LIKE '%Approved%'").get(userId);
    if (!existingNotif) {
      db.prepare(`
        INSERT INTO notifications (user_id, title, message, type, is_read, link)
        VALUES (?, 'Application Approved! Welcome to Aviora Education', 'Congratulations! Following your virtual interview, your tutor application has been marked as approved. All features are now accessible: you can begin operations, accept student bookings, and conduct classes. Your tutor profile is now live in the Aviora directory.', 'approval', 0, '#teacher-dashboard')
      `).run(userId);
    }

    // 4. Ensure operational sample data (upcoming accepted class and pending student request) so functions can be operated immediately
    const krystel = db.prepare("SELECT id FROM users WHERE email = 'comiakrystel65@gmail.com'").get();
    if (krystel) {
      const existingReq = db.prepare('SELECT id FROM tutoring_requests WHERE tutor_id = ? AND student_id = ?').get(userId, krystel.id);
      if (!existingReq) {
        db.prepare(`
          INSERT INTO tutoring_requests (
            student_id, tutor_id, subject, grade_level, requested_date, requested_time,
            duration_hours, hourly_rate, total_amount, status, notes, room_status
          ) VALUES (?, ?, 'Calculus BC', 'Grade 11-12', '2026-10-29', '14:00', 1.0, 45.0, 45.0, 'completed', 'Need help with Taylor Series convergence and integration by parts.', 'ended')
        `).run(krystel.id, userId);

        const existingTask = db.prepare('SELECT id FROM tutor_tasks WHERE tutor_id = ? AND student_id = ?').get(userId, krystel.id);
        if (!existingTask) {
          db.prepare(`
            INSERT INTO tutor_tasks (
              tutor_id, student_id, subject, title, description, due_date, status
            ) VALUES (?, ?, 'Calculus BC', 'Taylor Polynomials Practice Worksheet', 'Complete exercises 1 through 8 on finding the 3rd-degree Taylor polynomial centered at x=0.', '2026-11-02', 'assigned')
          `).run(userId, krystel.id);
        }
      }

      // Ensure conversation history with Krystel Comia exists and is preserved
      const existingKrystelMsg = db.prepare('SELECT id FROM messages WHERE sender_id = ? AND receiver_id = ?').get(krystel.id, userId);
      if (!existingKrystelMsg) {
        db.prepare(`
          INSERT INTO messages (sender_id, receiver_id, sender_name, sender_email, subject, content, status, is_read, created_at)
          VALUES (?, ?, 'Krystel Comia', 'comiakrystel65@gmail.com', 'Calculus BC Question', 'heello', 'seen', 1, '2026-11-09 02:06:00')
        `).run(krystel.id, userId);
      }

      const existingJoshuaReply = db.prepare('SELECT id FROM messages WHERE sender_id = ? AND receiver_id = ?').get(userId, krystel.id);
      if (!existingJoshuaReply) {
        db.prepare(`
          INSERT INTO messages (sender_id, receiver_id, sender_name, sender_email, subject, content, status, is_read, created_at)
          VALUES (?, ?, 'Joshua Garcia', 'joshuagarcia@gmail.com', 'Re: Calculus BC Question', 'Hello Krystel! I am here to help you with Calculus BC.', 'delivered', 0, '2026-11-09 04:56:33')
        `).run(userId, krystel.id);
      }

      // Ensure notification to student exists for tutor's reply so it appears in the notification section
      const tutorProf = db.prepare('SELECT id FROM tutor_profiles WHERE user_id = ?').get(userId);
      const tutorProfileId = tutorProf ? tutorProf.id : userId;
      const existingJoshuaNotif = db.prepare("SELECT id FROM notifications WHERE user_id = ? AND title LIKE '%Joshua Garcia%'").get(krystel.id);
      if (!existingJoshuaNotif) {
        db.prepare(`
          INSERT INTO notifications (user_id, title, message, type, is_read, link)
          VALUES (?, 'New Message from Joshua Garcia', 'Hello Krystel! I am here to help you with Calculus BC.', 'message', 0, ?)
        `).run(krystel.id, `#messages?tutor=${tutorProfileId}`);
      }
    }

    const lucas = db.prepare("SELECT id FROM users WHERE email = 'student@aviora.edu'").get();
    if (lucas) {
      const existingReq2 = db.prepare('SELECT id FROM tutoring_requests WHERE tutor_id = ? AND student_id = ?').get(userId, lucas.id);
      if (!existingReq2) {
        db.prepare(`
          INSERT INTO tutoring_requests (
            student_id, tutor_id, subject, grade_level, requested_date, requested_time,
            duration_hours, hourly_rate, total_amount, status, notes, room_status
          ) VALUES (?, ?, 'Algebra', 'Grade 9-10', '2026-10-30', '10:00', 1.0, 45.0, 45.0, 'pending', 'Looking for a structured review on quadratic functions and graphing parabolas.', 'closed')
        `).run(lucas.id, userId);
      }
    }

    // Ensure authentic student reviews and ratings for Joshua Garcia
    if (krystel) {
      const completedKrystelReq = db.prepare("SELECT id FROM tutoring_requests WHERE tutor_id = ? AND student_id = ? AND status = 'completed'").get(userId, krystel.id);
      const existingKrystelRev = db.prepare('SELECT id FROM reviews WHERE tutor_id = ? AND student_id = ?').get(userId, krystel.id);
      if (!existingKrystelRev && completedKrystelReq) {
        db.prepare(`
          INSERT INTO reviews (request_id, student_id, tutor_id, rating, comment, created_at)
          VALUES (?, ?, ?, 5, 'Joshua is an exceptional mathematics educator! He made Taylor Series convergence and integration by parts intuitive and easy to follow. He was very patient with all of my questions.', '2026-10-30 15:30:00')
        `).run(completedKrystelReq.id, krystel.id, userId);
      }
    }

    if (lucas) {
      const existingLucasRev = db.prepare('SELECT id FROM reviews WHERE tutor_id = ? AND student_id = ?').get(userId, lucas.id);
      const lucasReq = db.prepare('SELECT id FROM tutoring_requests WHERE tutor_id = ? AND student_id = ?').get(userId, lucas.id);
      if (!existingLucasRev) {
        db.prepare(`
          INSERT INTO reviews (request_id, student_id, tutor_id, rating, comment, created_at)
          VALUES (?, ?, ?, 5, 'Very engaging and structured teaching style. Helped me prepare thoroughly for my polynomial algebra quiz!', '2026-11-02 11:15:00')
        `).run(lucasReq ? lucasReq.id : null, lucas.id, userId);
      } else if (!existingLucasRev.request_id && lucasReq) {
        db.prepare('UPDATE reviews SET request_id = ? WHERE id = ?').run(lucasReq.id, existingLucasRev.id);
      }
    }

    const sophia = db.prepare('SELECT id FROM users WHERE email = ?').get('sophia.martinez@gmail.com');
    if (sophia) {
      const existingSophiaRev = db.prepare('SELECT id FROM reviews WHERE tutor_id = ? AND student_id = ?').get(userId, sophia.id);
      if (!existingSophiaRev) {
        db.prepare(`
          INSERT INTO reviews (request_id, student_id, tutor_id, rating, comment, created_at)
          VALUES (NULL, ?, ?, 5, 'Joshua is phenomenal! His step-by-step calculus explanations and intuitive visual examples helped me ace my AP Calculus exam. Highly recommend him to any student!', '2026-10-12 14:20:00')
        `).run(sophia.id, userId);
      }
    }

    const maya = db.prepare('SELECT id FROM users WHERE email = ?').get('maya.patel@gmail.com');
    if (maya) {
      const existingMayaRev = db.prepare('SELECT id FROM reviews WHERE tutor_id = ? AND student_id = ?').get(userId, maya.id);
      if (!existingMayaRev) {
        db.prepare(`
          INSERT INTO reviews (request_id, student_id, tutor_id, rating, comment, created_at)
          VALUES (NULL, ?, ?, 5, 'Exceptional educator! Very clear, patient, and prepared. His practice worksheets and interactive problem-solving boosted my confidence in high school mathematics.', '2026-08-15 09:45:00')
        `).run(maya.id, userId);
      }
    }

    // Update Joshua's live rating and review count
    const reviewStats = db.prepare('SELECT AVG(rating) as avg_rating, COUNT(*) as count FROM reviews WHERE tutor_id = ?').get(userId);
    if (reviewStats && reviewStats.count > 0) {
      db.prepare('UPDATE tutor_profiles SET rating = ?, reviews_count = ? WHERE user_id = ?')
        .run(Math.round(reviewStats.avg_rating * 10) / 10, reviewStats.count, userId);
    }
  } catch (err) {
    console.error('Error ensuring Joshua Garcia account:', err);
  }
}

// Idempotently ensure one active December class exists on Krystel Comia's account
function ensureKrystelAssignedClass() {
  try {
    const alreadySeeded = db.prepare("SELECT value FROM platform_settings WHERE key = 'krystel_extra_class_seeded_v1'").get();
    if (alreadySeeded) return null;

    const krystel = db.prepare("SELECT id, email FROM users WHERE LOWER(email) = LOWER('comiakrystel65@gmail.com')").get();
    if (!krystel) return null;

    const tutor = db.prepare(`
      SELECT u.id, COALESCE(tp.hourly_rate, 45.0) AS rate
      FROM users u
      LEFT JOIN tutor_profiles tp ON tp.user_id = u.id
      WHERE LOWER(u.email) IN ('joshuagarcia@gmail.com', 'elena.vance@aviora.edu')
      ORDER BY CASE WHEN LOWER(u.email) = 'joshuagarcia@gmail.com' THEN 0 ELSE 1 END
      LIMIT 1
    `).get();
    if (!tutor) return null;

    let classRow = db.prepare(`
      SELECT id FROM tutoring_requests
      WHERE student_id = ? AND tutor_id = ? AND subject = 'Mathematics' AND requested_date = '2026-12-11'
      LIMIT 1
    `).get(krystel.id, tutor.id);

    if (!classRow) {
      const ins = db.prepare(`
        INSERT INTO tutoring_requests (
          student_id, tutor_id, subject, grade_level, requested_date, requested_time,
          duration_hours, hourly_rate, total_amount, status, payment_method,
          notes, tutor_response_note, room_status, room_started_at, timer_accumulated_seconds
        ) VALUES (
          ?, ?, 'Mathematics', 'Grade 11 - High School', '2026-12-11', '14:00 - 14:50',
          1.0, ?, ?, 'accepted', 'card',
          'Quadratic functions, factoring polynomials, and graphing parabolas.',
          'Confirmed! Your live Mathematics virtual classroom is open and ready for your session.',
          'open', NULL, 0
        )
      `).run(krystel.id, tutor.id, tutor.rate, tutor.rate);
      classRow = { id: Number(ins.lastInsertRowid) };
    }

    db.prepare(`
      INSERT OR REPLACE INTO platform_settings (key, value, updated_at)
      VALUES ('krystel_extra_class_seeded_v1', '1', CURRENT_TIMESTAMP)
    `).run();

    return classRow;
  } catch (err) {
    console.error('Error ensuring Krystel assigned class:', err);
    return null;
  }
}

// Idempotently ensure one active current-time class exists on Krystel Comia's account
function ensureKrystelCurrentTimeClass() {
  try {
    const alreadySeeded = db.prepare("SELECT value FROM platform_settings WHERE key = 'krystel_current_time_class_seeded_v1'").get();
    if (alreadySeeded) return null;

    const krystel = db.prepare("SELECT id, email FROM users WHERE LOWER(email) = LOWER('comiakrystel65@gmail.com')").get();
    if (!krystel) return null;

    const tutor = db.prepare(`
      SELECT u.id, COALESCE(tp.hourly_rate, 45.0) AS rate
      FROM users u
      LEFT JOIN tutor_profiles tp ON tp.user_id = u.id
      WHERE LOWER(u.email) IN ('joshuagarcia@gmail.com', 'elena.vance@aviora.edu')
      ORDER BY CASE WHEN LOWER(u.email) = 'joshuagarcia@gmail.com' THEN 0 ELSE 1 END
      LIMIT 1
    `).get();
    if (!tutor) return null;

    let classRow = db.prepare(`
      SELECT id FROM tutoring_requests
      WHERE student_id = ? AND tutor_id = ? AND subject = 'Algebra' AND requested_date = '2026-12-11' AND requested_time = '01:30 - 02:20'
      LIMIT 1
    `).get(krystel.id, tutor.id);

    if (!classRow) {
      const ins = db.prepare(`
        INSERT INTO tutoring_requests (
          student_id, tutor_id, subject, grade_level, requested_date, requested_time,
          duration_hours, hourly_rate, total_amount, status, payment_method,
          notes, tutor_response_note, room_status, room_started_at, timer_accumulated_seconds
        ) VALUES (
          ?, ?, 'Algebra', 'Grade 11 - High School', '2026-12-11', '01:30 - 02:20',
          1.0, ?, ?, 'accepted', 'card',
          'Linear systems, quadratic equations, and function transformations.',
          'Confirmed! Your live Algebra virtual classroom is open and ready for this session.',
          'open', NULL, 0
        )
      `).run(krystel.id, tutor.id, tutor.rate, tutor.rate);
      classRow = { id: Number(ins.lastInsertRowid) };
    }

    db.prepare(`
      INSERT OR REPLACE INTO platform_settings (key, value, updated_at)
      VALUES ('krystel_current_time_class_seeded_v1', '1', CURRENT_TIMESTAMP)
    `).run();

    return classRow;
  } catch (err) {
    console.error('Error ensuring Krystel current-time class:', err);
    return null;
  }
}

function getUserPreferences(userId) {
  try {
    let prefs = db.prepare('SELECT * FROM user_preferences WHERE user_id = ?').get(userId);
    const userRow = db.prepare('SELECT email FROM users WHERE id = ?').get(userId);
    const userEmail = userRow ? userRow.email : null;
    if (!prefs) {
      db.prepare(`
        INSERT OR IGNORE INTO user_preferences (user_id, theme, language, font_size, timezone, country, notif_website, notif_gmail, notif_security_emails, notif_announcements, notif_transactions, notif_lessons, notif_calendar, notif_messages, notif_reports, linked_gmail)
        VALUES (?, 'light', 'en-US', 'normal', 'America/New_York', 'United States', 1, 1, 1, 1, 1, 1, 1, 1, 0, ?)
      `).run(userId, userEmail);
      prefs = db.prepare('SELECT * FROM user_preferences WHERE user_id = ?').get(userId);
    } else if (!prefs.linked_gmail && userEmail) {
      try {
        db.prepare('UPDATE user_preferences SET linked_gmail = ?, notif_gmail = COALESCE(notif_gmail, 1) WHERE user_id = ?').run(userEmail, userId);
        prefs.linked_gmail = userEmail;
        if (prefs.notif_gmail === undefined || prefs.notif_gmail === null) prefs.notif_gmail = 1;
      } catch (e) { }
    }
    if (prefs) {
      if (prefs.theme && prefs.theme !== 'light') {
        try {
          db.prepare("UPDATE user_preferences SET theme = 'light' WHERE user_id = ?").run(userId);
        } catch (e) { }
      }
      prefs.theme = 'light';
      if (prefs.notif_website === undefined || prefs.notif_website === null) prefs.notif_website = 1;
      if (prefs.notif_gmail === undefined || prefs.notif_gmail === null) prefs.notif_gmail = 1;
      if (prefs.notif_security_emails === undefined || prefs.notif_security_emails === null) prefs.notif_security_emails = 1;
      if (prefs.notif_announcements === undefined || prefs.notif_announcements === null) prefs.notif_announcements = 1;
      if (prefs.notif_transactions === undefined || prefs.notif_transactions === null) prefs.notif_transactions = 1;
    }
    return prefs;
  } catch (err) {
    console.error('Error fetching user preferences:', err);
    return {
      user_id: userId,
      theme: 'light',
      language: 'en-US',
      font_size: 'normal',
      timezone: 'America/New_York',
      country: 'United States',
      notif_website: 1,
      notif_gmail: 1,
      notif_security_emails: 1,
      notif_announcements: 1,
      notif_transactions: 1,
      notif_lessons: 1,
      notif_calendar: 1,
      notif_messages: 1,
      notif_reports: 0
    };
  }
}

function saveUserPreferences(userId, prefs = {}) {
  try {
    const existing = db.prepare('SELECT id FROM user_preferences WHERE user_id = ?').get(userId);
    if (existing) {
      db.prepare(`
        UPDATE user_preferences
        SET theme = 'light',
            language = COALESCE(?, language),
            country = COALESCE(?, country),
            timezone = COALESCE(?, timezone),
            font_size = COALESCE(?, font_size),
            notif_website = COALESCE(?, notif_website),
            notif_gmail = COALESCE(?, notif_gmail),
            notif_security_emails = COALESCE(?, notif_security_emails),
            notif_announcements = COALESCE(?, notif_announcements),
            notif_transactions = COALESCE(?, notif_transactions),
            notif_lessons = COALESCE(?, notif_lessons),
            notif_calendar = COALESCE(?, notif_calendar),
            notif_messages = COALESCE(?, notif_messages),
            notif_reports = COALESCE(?, notif_reports),
            linked_gmail = COALESCE(?, linked_gmail),
            tutor_signup_profile = COALESCE(?, tutor_signup_profile),
            registration_immutable = COALESCE(?, registration_immutable),
            updated_at = CURRENT_TIMESTAMP
        WHERE user_id = ?
      `).run(
        prefs.language !== undefined ? prefs.language : null,
        prefs.country !== undefined ? prefs.country : null,
        prefs.timezone !== undefined ? prefs.timezone : null,
        prefs.font_size !== undefined ? prefs.font_size : null,
        prefs.notif_website !== undefined ? prefs.notif_website : null,
        prefs.notif_gmail !== undefined ? prefs.notif_gmail : null,
        prefs.notif_security_emails !== undefined ? prefs.notif_security_emails : null,
        prefs.notif_announcements !== undefined ? prefs.notif_announcements : null,
        prefs.notif_transactions !== undefined ? prefs.notif_transactions : null,
        prefs.notif_lessons !== undefined ? prefs.notif_lessons : null,
        prefs.notif_calendar !== undefined ? prefs.notif_calendar : null,
        prefs.notif_messages !== undefined ? prefs.notif_messages : null,
        prefs.notif_reports !== undefined ? prefs.notif_reports : null,
        prefs.linked_gmail !== undefined ? prefs.linked_gmail : null,
        prefs.tutor_signup_profile !== undefined
          ? (typeof prefs.tutor_signup_profile === 'string' ? prefs.tutor_signup_profile : JSON.stringify(prefs.tutor_signup_profile))
          : null,
        prefs.registration_immutable !== undefined
          ? (typeof prefs.registration_immutable === 'string' ? prefs.registration_immutable : JSON.stringify(prefs.registration_immutable))
          : null,
        userId
      );
    } else {
      const userRow = db.prepare('SELECT email FROM users WHERE id = ?').get(userId);
      const userEmail = userRow ? userRow.email : null;
      const serializedTutorSignup = prefs.tutor_signup_profile !== undefined
        ? (typeof prefs.tutor_signup_profile === 'string' ? prefs.tutor_signup_profile : JSON.stringify(prefs.tutor_signup_profile))
        : null;
      const serializedImmutable = prefs.registration_immutable !== undefined
        ? (typeof prefs.registration_immutable === 'string' ? prefs.registration_immutable : JSON.stringify(prefs.registration_immutable))
        : null;
      db.prepare(`
        INSERT INTO user_preferences (user_id, theme, language, country, timezone, font_size, notif_website, notif_gmail, notif_security_emails, notif_announcements, notif_transactions, notif_lessons, notif_calendar, notif_messages, notif_reports, linked_gmail, tutor_signup_profile, registration_immutable)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        userId,
        prefs.theme || 'light',
        prefs.language || 'en-US',
        prefs.country || 'United States',
        prefs.timezone || 'America/New_York',
        prefs.font_size || 'normal',
        prefs.notif_website !== undefined ? prefs.notif_website : 1,
        prefs.notif_gmail !== undefined ? prefs.notif_gmail : 1,
        prefs.notif_security_emails !== undefined ? prefs.notif_security_emails : 1,
        prefs.notif_announcements !== undefined ? prefs.notif_announcements : 1,
        prefs.notif_transactions !== undefined ? prefs.notif_transactions : 1,
        prefs.notif_lessons !== undefined ? prefs.notif_lessons : 1,
        prefs.notif_calendar !== undefined ? prefs.notif_calendar : 1,
        prefs.notif_messages !== undefined ? prefs.notif_messages : 1,
        prefs.notif_reports !== undefined ? prefs.notif_reports : 0,
        prefs.linked_gmail || userEmail,
        serializedTutorSignup,
        serializedImmutable
      );
    }
    return getUserPreferences(userId);
  } catch (err) {
    console.error('Error saving user preferences in db.js:', err);
    return null;
  }
}

function ensureBuddySeedData() {
  try {
    const existing = db.prepare('SELECT id FROM buddy_sessions LIMIT 1').get();
    if (existing) return;

    const lucas = db.prepare('SELECT id FROM users WHERE email = ?').get('student@aviora.edu');
    const sophia = db.prepare('SELECT id FROM users WHERE email = ?').get('sophia.martinez@gmail.com');
    const maya = db.prepare('SELECT id FROM users WHERE email = ?').get('maya.patel@gmail.com');
    const adminUser = db.prepare('SELECT id FROM users WHERE role = ?').get('admin');

    if (lucas && sophia) {
      // 1. Scheduled Peer Aviora Buddy Session (Admin assigned & scheduled - 30-Minute Call)
      const sess1 = db.prepare(`
        INSERT INTO buddy_sessions (
          session_code, session_type, tutor_id, student1_id, student2_id,
          subject, topic, scheduled_date, scheduled_time, duration_minutes, fee_per_student, total_fee,
          status, room_status, room_started_at
        ) VALUES (
          'BUDDY-7482', 'peer_study', NULL, ?, ?,
          'AP Calculus BC & Quiz Bee Duel', 'Derivatives, Limits & Math Speed Battle', '2026-10-30', '16:00 - 16:30 (30m)', 30,
          6.00, 12.00, 'active', 'open', CURRENT_TIMESTAMP
        )
      `).run(lucas.id, sophia.id);

      db.prepare(`
        INSERT INTO buddy_messages (session_id, sender_id, sender_name, sender_role, message)
        VALUES (?, ?, 'Aviora Administration', 'admin', 'Schedule Confirmed by Admin: Date: 2026-10-30 • Time: 16:00 - 16:30 (30m call). Lucas and Sophia are paired for AP Calculus BC Duo Co-Learning.')
      `).run(sess1.lastInsertRowid, adminUser ? adminUser.id : lucas.id);

      db.prepare(`
        INSERT INTO buddy_messages (session_id, sender_id, sender_name, sender_role, message)
        VALUES (?, ?, 'Lucas Taylor', 'student', 'Excited for the Quiz Bee and discussion topics! Ready when you are.')
      `).run(sess1.lastInsertRowid, lucas.id);

      db.prepare(`
        INSERT INTO buddy_messages (session_id, sender_id, sender_name, sender_role, message)
        VALUES (?, ?, 'Sophia Martinez', 'student', 'Let’s do this! Good luck Lucas 🚀')
      `).run(sess1.lastInsertRowid, sophia.id);
    }

    if (lucas && maya) {
      // 2. Peer Study Aviora Buddy Session (Scheduled - 30-Minute Call)
      const sess2 = db.prepare(`
        INSERT INTO buddy_sessions (
          session_code, session_type, tutor_id, student1_id, student2_id,
          subject, topic, scheduled_date, scheduled_time, duration_minutes, fee_per_student, total_fee,
          status, room_status, room_started_at
        ) VALUES (
          'BUDDY-9134', 'peer_study', NULL, ?, ?,
          'Physics Mechanics & Vocab Sprint', 'Kinematics Equations & Concept Matching', '2026-10-31', '17:00 - 17:30 (30m)', 30,
          6.00, 12.00, 'active', 'open', CURRENT_TIMESTAMP
        )
      `).run(lucas.id, maya.id);

      db.prepare(`
        INSERT INTO buddy_messages (session_id, sender_id, sender_name, sender_role, message)
        VALUES (?, ?, 'Lucas Taylor', 'student', 'Hey Maya! Ready to tackle the physics kinematics problems together?')
      `).run(sess2.lastInsertRowid, lucas.id);

      db.prepare(`
        INSERT INTO buddy_messages (session_id, sender_id, sender_name, sender_role, message)
        VALUES (?, ?, 'Maya Patel', 'student', 'Hey Lucas! Yes, let’s do the Concept Match tiles first to warm up!')
      `).run(sess2.lastInsertRowid, maya.id);
    }

    if (sophia) {
      // 3. Pending Aviora Buddy Booking (Awaiting Admin Scheduling & Student Assignment)
      db.prepare(`
        INSERT INTO buddy_sessions (
          session_code, session_type, tutor_id, student1_id, student2_id,
          subject, topic, scheduled_date, scheduled_time, fee_per_student, total_fee,
          status, room_status, room_started_at
        ) VALUES (
          'BUDDY-3829', 'peer_study', NULL, ?, NULL,
          'Organic Chemistry & Molecular Reactions', 'Reaction Mechanisms & Discussion Topics', 'Pending Admin Scheduling', 'Pending Admin Scheduling',
          6.00, 12.00, 'pending', 'closed', CURRENT_TIMESTAMP
        )
      `).run(sophia.id);
    }
  } catch (err) {
    console.error('Error seeding buddy sessions:', err);
  }
}

function ensureInquirySeedData() {
  try {
    const demoRows = db.prepare(`
      SELECT id FROM inquiries
      WHERE LOWER(COALESCE(email, '')) IN ('maria.santos@gmail.com', 'david.chen@outlook.com', 'emily.watson@mit.edu')
         OR (LOWER(COALESCE(email, '')) = 'student@aviora.edu' AND LOWER(COALESCE(name, '')) = 'samantha taylor' AND LOWER(COALESCE(subject, '')) = 'ap physics & calculus diagnostic')
    `).all();
    if (demoRows.length > 0) {
      const ids = demoRows.map(r => Number(r.id)).filter(Boolean);
      const ph = ids.map(() => '?').join(', ');
      try {
        db.prepare(`DELETE FROM inquiry_messages WHERE inquiry_id IN (${ph})`).run(...ids);
      } catch (e) { }
      db.prepare(`DELETE FROM inquiries WHERE id IN (${ph})`).run(...ids);
    }
  } catch (err) {
    console.error('Error cleaning demo inquiries:', err);
  }
}

function ensureTutorSeedData() {
  try {
    const elena = db.prepare("SELECT id FROM users WHERE email = 'elena.vance@aviora.edu'").get();
    const krystel = db.prepare("SELECT id FROM users WHERE email = 'comiakrystel65@gmail.com'").get();
    const lucas = db.prepare("SELECT id FROM users WHERE email = 'student@aviora.edu'").get();
    const sophia = db.prepare("SELECT id FROM users WHERE email = 'sophia.martinez@gmail.com'").get();

    if (!elena) return;

    // 1. Seed Occupied Slots
    const existingOccupied = db.prepare("SELECT id FROM tutor_occupied_slots WHERE tutor_id = ? LIMIT 1").get(elena.id);
    if (!existingOccupied) {
      const occupiedSlots = [
        { day: 'Wednesday', slot: '04:00 PM', reason: 'Department Research & Lab Seminar' },
        { day: 'Friday', slot: '07:00 PM', reason: 'Personal Time / Academic Colloquium' },
        { day: 'Sunday', slot: '09:00 AM', reason: 'Curriculum Planning & Rest' }
      ];
      for (const s of occupiedSlots) {
        db.prepare(`
          INSERT OR IGNORE INTO tutor_occupied_slots (tutor_id, day_of_week, time_slot, reason)
          VALUES (?, ?, ?, ?)
        `).run(elena.id, s.day, s.slot, s.reason);
      }
    }

    // 2. Seed Student Academic Tasks & Grading
    const existingTasks = db.prepare("SELECT id FROM tutor_tasks WHERE tutor_id = ? LIMIT 1").get(elena.id);
    if (!existingTasks && (krystel || lucas)) {
      if (krystel) {
        // Task 1: Graded
        db.prepare(`
          INSERT INTO tutor_tasks (
            tutor_id, student_id, subject, title, description, due_date, status,
            student_submission, submitted_at, grade, feedback, graded_at
          ) VALUES (
            ?, ?, 'Calculus BC', 'Taylor Polynomial Convergence & Error Bounds',
            'Work through Problems 1-8 on Maclaurin expansions for sin(x), e^x, and cos(x). Derive Lagrange error bounds up to n=5.',
            '2026-10-22', 'graded',
            'Completed all 8 problems with derivations. Derived Lagrange bound |R_n(x)| <= M|x|^(n+1)/(n+1)! with M=1 on [-pi, pi]. Scanned PDF attached.',
            datetime('now', '-4 days'), '98/100 (A+)',
            'Outstanding rigor and conceptual clarity! Your derivation of the error bound on Problem 5 was exemplary.',
            datetime('now', '-3 days')
          )
        `).run(elena.id, krystel.id);

        // Task 2: Submitted (Pending Grading)
        db.prepare(`
          INSERT INTO tutor_tasks (
            tutor_id, student_id, subject, title, description, due_date, status,
            student_submission, submitted_at
          ) VALUES (
            ?, ?, 'Calculus BC', 'Integration by Parts Diagnostic Problem Set',
            'Apply tabular integration by parts to evaluate definite integrals with oscillating factors. Show step-by-step reduction formulas.',
            '2026-10-26', 'submitted',
            'Finished all 5 definite integrals. Verified reduction formulas for int(x^n * e^(-x) dx) from 0 to inf. Solution sheet uploaded.',
            datetime('now', '-6 hours')
          )
        `).run(elena.id, krystel.id);

        // Task 3: Assigned (In Progress)
        db.prepare(`
          INSERT INTO tutor_tasks (
            tutor_id, student_id, subject, title, description, due_date, status
          ) VALUES (
            ?, ?, 'Calculus BC', 'Parametric Curves & Arc Length Formulations',
            'Analyze cycloid trajectories and calculate exact arc length between cusps using standard Riemann integration.',
            '2026-10-30', 'assigned'
          )
        `).run(elena.id, krystel.id);
      }

      if (lucas) {
        // Task for Lucas: Graded
        db.prepare(`
          INSERT INTO tutor_tasks (
            tutor_id, student_id, subject, title, description, due_date, status,
            student_submission, submitted_at, grade, feedback, graded_at
          ) VALUES (
            ?, ?, 'Calculus BC', 'Derivatives Optimization Practice Exam',
            'Complete the 6 free-response optimization problems focusing on profit maximization and minimal surface area cylinders.',
            '2026-10-20', 'graded',
            'All critical points derived with first and second derivative tests documented.',
            datetime('now', '-6 days'), '94/100 (A)',
            'Great job using the second derivative test to confirm relative extrema. Keep up the disciplined notation.',
            datetime('now', '-5 days')
          )
        `).run(elena.id, lucas.id);
      }
    }

    // 3. Ensure Historical Monthly Sessions for Rich Earnings Ledger
    if (lucas && sophia) {
      const historicalCheck = db.prepare("SELECT COUNT(*) as count FROM tutoring_requests WHERE tutor_id = ? AND status = 'completed'").get(elena.id);
      if (historicalCheck.count < 4) {
        // September 2026 completed session
        db.prepare(`
          INSERT INTO tutoring_requests (
            student_id, tutor_id, subject, grade_level, requested_date, requested_time,
            duration_hours, hourly_rate, total_amount, status, room_status, created_at
          ) VALUES (
            ?, ?, 'Calculus BC', 'Grade 11 - High School', '2026-09-24', '15:00',
            1.0, 65.0, 65.0, 'completed', 'ended', '2026-09-24 15:00:00'
          )
        `).run(lucas.id, elena.id);

        // September 2026 completed session 2
        db.prepare(`
          INSERT INTO tutoring_requests (
            student_id, tutor_id, subject, grade_level, requested_date, requested_time,
            duration_hours, hourly_rate, total_amount, status, room_status, created_at
          ) VALUES (
            ?, ?, 'Calculus BC', 'Grade 12 - High School', '2026-09-18', '16:30',
            1.5, 65.0, 97.50, 'completed', 'ended', '2026-09-18 16:30:00'
          )
        `).run(sophia.id, elena.id);

        // August 2026 completed session
        db.prepare(`
          INSERT INTO tutoring_requests (
            student_id, tutor_id, subject, grade_level, requested_date, requested_time,
            duration_hours, hourly_rate, total_amount, status, room_status, created_at
          ) VALUES (
            ?, ?, 'Calculus BC', 'Grade 11 - High School', '2026-08-28', '14:00',
            1.0, 65.0, 65.0, 'completed', 'ended', '2026-08-28 14:00:00'
          )
        `).run(lucas.id, elena.id);
      }
    }
  } catch (err) {
    console.error('Error seeding tutor data:', err);
  }
}

function ensurePaymentSettings() {
  try {
    const existing = db.prepare('SELECT id FROM payment_settings WHERE id = 1').get();
    if (!existing) {
      db.prepare(`
        INSERT INTO payment_settings (id, paypal_holder_name, paypal_contact, paypal_email, paypal_business_email, gcash_holder_name, gcash_number)
        VALUES (1, 'Stephanie Nicole Debo Manalo', '09945586658', 'snmanalo26@gmail.com', 'snmanalo26@gmail.com', 'ST******E N****E M.', '09945586658')
      `).run();
    } else {
      db.prepare(`
        UPDATE payment_settings
        SET paypal_holder_name = COALESCE(NULLIF(paypal_holder_name, ''), 'Stephanie Nicole Debo Manalo'),
            paypal_contact = COALESCE(NULLIF(paypal_contact, ''), '09945586658'),
            paypal_email = COALESCE(NULLIF(paypal_email, ''), 'snmanalo26@gmail.com'),
            paypal_business_email = COALESCE(NULLIF(paypal_business_email, ''), 'snmanalo26@gmail.com'),
            gcash_holder_name = COALESCE(NULLIF(gcash_holder_name, ''), 'ST******E N****E M.'),
            gcash_number = COALESCE(NULLIF(gcash_number, ''), '09945586658')
        WHERE id = 1
      `).run();
    }
  } catch (err) {
    console.warn('ensurePaymentSettings warning:', err.message);
  }
}

function ensureAdminModulesSeedData() {
  try {
    // 1. Seed default Aviora Set-up configuration (idempotent - preserves edits)
    const existingSetup = db.prepare("SELECT value FROM platform_settings WHERE key = 'aviora_setup_config'").get();
    if (!existingSetup) {
      const defaultSetup = {
        siteName: 'Aviora Education',
        tagline: 'Your Potential. Your Path. Your Future.',
        description: 'Aviora Education is a next-generation academic mentorship platform dedicated to student excellence, personalized tutoring, and educator empowerment.',
        logoUrl: '/assets/logo.png?v=3',
        wordmarkUrl: '/assets/wordmark.png?v=1',
        contactEmail: 'avioracompany28@gmail.com',
        supportPhone: '+1 (800) 555-AVIO',
        officeAddress: 'Global Online Campus & Academic Center',
        instagramHandle: 'avioraeducationph',
        facebookName: 'Aviora Education',
        xHandle: 'AvioraEducation',
        tiktokHandle: 'avioraeducation',
        announcementEnabled: false,
        announcementText: 'Welcome to Aviora Education 2026! Explore verified 1-on-1 tutors, Aviora Buddy co-learning, and flexible subscription plans.',
        announcementType: 'info',
        defaultTimezone: 'America/New_York',
        defaultCurrency: 'USD',
        allowStudentSignup: true,
        allowTutorSignup: true,
        trialEnabled: true,
        maintenanceMode: false,
        learningCategories: [
          'STEM & Mathematics',
          'Sciences & Pre-Med',
          'Computer Science & AI',
          'Humanities & Writing',
          'Languages & ESL',
          'Arts & Creative Studio',
          'Test Preparation'
        ],
        subjects: [
          'AP Calculus AB/BC',
          'Physics Mechanics',
          'Organic Chemistry',
          'Python Programming',
          'College Admissions Essays',
          'Algebra & Geometry',
          'Biology & Life Sciences',
          'English & Literature'
        ],
        termsTitle: 'Aviora Education Terms of Service',
        termsContent: 'Academic Integrity\nAviora Education provides conceptual tutoring, exam preparation, and mentoring. Tutors and students agree to adhere to strict institutional honor codes and academic integrity standards.\n\nVerification & Directory Rules\nOnly educators whose academic credentials and background have been formally vetted and approved by our Academic Board will be listed publicly on the Aviora tutor directory.\n\nCancellation & Rescheduling\nStudents and tutors may reschedule or cancel upcoming tutoring sessions up to 3 hours prior to scheduled start times without penalty.\n\nClass Duration\nAll subjects are a maximum of 50 minutes of class per session to optimize student focus and academic retention.',
        privacyTitle: 'Aviora Education Privacy Policy',
        privacyContent: 'Data Protection & Trust\nAt Aviora Education, privacy and security are fundamental principles. We collect and process user data solely to facilitate academic matching, session scheduling, and secure communication between verified tutors and students.\n\nCredential Security\nAll educator credentials, academic degrees, and verification documents are stored securely on encrypted servers. Only authorized academic directors have permission to audit educator background records.\n\nCookies & Session Management\nAuthentication tokens are managed strictly via industry standard JWT protocols. We do not sell personal student or tutor information to third-party advertisers.'
      };
      db.prepare("INSERT OR IGNORE INTO platform_settings (key, value) VALUES ('aviora_setup_config', ?)").run(JSON.stringify(defaultSetup));
    }

    // 2. Seed Achievement Categories (idempotent)
    const defaultCategories = [
      ['drawing', 'Drawing & Illustration', 'Visual artwork, fine arts, digital sketching, and illustration portfolios.', 'Original student artwork verified by a faculty mentor or administrator.', '🎨'],
      ['craft', 'Craft & DIY Studio', 'Physical models, origami, mixed media, sculpture, and creative builds.', 'Completed hands-on project with reflection notes and photo proof.', '✂️'],
      ['academic_excellence', 'Academic Excellence', 'Honors distinction for outstanding performance and mastery across lessons.', 'Completion of coursework with consistently high mentor feedback.', '🏅'],
      ['course_milestone', 'Course Completion Milestone', 'Recognition for completing a structured subject milestone or full module.', 'Completion of assigned lessons and submitted capstone activities.', '🎓'],
      ['stem_mastery', 'STEM Research & Mastery', 'Problem-solving distinction in mathematics, physics, coding, or laboratory sciences.', 'Verified mastery in analytical STEM tasks or assessments.', '🔬'],
      ['consistent_learner', 'Consistent Learning Streak', 'Recognition for steady weekly attendance, punctuality, and active class participation.', 'Sustained lesson attendance without unexcused absences.', '🔥']
    ];
    const insertCat = db.prepare(`
      INSERT OR IGNORE INTO achievement_categories (slug, name, description, criteria, badge_icon, is_active)
      VALUES (?, ?, ?, ?, ?, 1)
    `);
    for (const c of defaultCategories) {
      insertCat.run(...c);
    }

    // 3. Seed Subscription Plans matching current Aviora plans (idempotent)
    const defaultPlans = [
      ['trial', 'Trial Lesson', '1-Time Trial', 'Introductory 1-on-1 lesson (25 or 50 min) to meet your tutor, discuss goals, preview the live classroom, and receive post-class written feedback.', 1, 60, 25, 0.00, 0.50, ['1 Trial Lesson (strictly 1-time use per account)', 'Valid for 60 Days from purchase (resets after expiry)', 'Choose 25-Min or 50-Min class duration', 'Pick your tutor, subject topic, date & time (3h+ notice)', 'Live HD video, screen share & in-class chat', 'Written post-class tutor feedback & lesson review'], 1, 0, 0, 1, 1],
      ['4_lessons', '4 Lessons Package', 'Starter', 'Focused 30-day starter package for homework help, topic revision, or upcoming quiz prep across 4 50-minute 1-on-1 live video lessons.', 4, 30, 50, 220.00, 0.30, ['4 1-on-1 Live Lessons (up to 50m each)', 'Valid for 30 Days from purchase (resets after expiry)', 'Pick dates, times & per-lesson topics flexibly', 'Upfront payment; reschedule with 3h+ advance notice', 'Live HD video, screen share, chat & voice transcripts', 'Post-class tutor feedback, lesson logs & direct messaging'], 0, 0, 0, 1, 2],
      ['8_lessons', '8 Lessons Package', 'Most Popular', 'Structured bi-weekly or twice-weekly mastery track with 8 live 50-minute lessons to elevate grades and build subject confidence within 30 days.', 8, 30, 50, 399.00, 0.30, ['8 1-on-1 Live Lessons (up to 50m each)', 'Valid for 30 Days from purchase (resets after expiry)', 'Assign custom topics, tutors & schedules per class', 'Priority calendar selection & AI transcript archiving', 'Includes full live classroom suite & interactive tools', 'Priority tutor messaging & progress milestone notes'], 0, 1, 0, 1, 3],
      ['12_lessons', '12 Lessons Package', 'Honors', 'Comprehensive 60-day semester acceleration package across 12 live 50-minute classes with full calendar flexibility and voucher eligibility.', 12, 60, 50, 540.00, 0.30, ['12 1-on-1 Live Lessons (up to 50m each)', 'Valid for 60 Days from purchase (resets after expiry)', 'Voucher & Spin-Wheel discount eligible at checkout', 'Flexible rescheduling up to 3 hours prior to session', 'Full session transcripts, written tutor feedback & logs', 'Ideal for AP, IB, SAT/ACT, or full-term honors courses'], 0, 0, 0, 1, 4],
      ['16_lessons', '16 Lessons Package', 'Elite Scholar', 'Intensive 60-day multi-subject academic mentorship spanning 16 live 50-minute lessons for accelerated STEM, humanities, or exam mastery.', 16, 60, 50, 720.00, 0.30, ['16 1-on-1 Live Lessons (up to 50m each)', 'Valid for 60 Days from purchase (resets after expiry)', 'Multi-tutor & multi-subject lesson allocation', 'Voucher & Spin-Wheel discount eligible at checkout', 'Live HD video, recordings/transcripts & coursework tasks', 'Comprehensive tutor progress reports & priority support'], 0, 0, 0, 1, 5],
      ['20_lessons', '20 Lessons Package', 'Suggested', 'Capstone 60-day premier academic mentorship experience with 20 customized 50-minute 1-on-1 sessions, priority booking, and full-term support.', 20, 60, 50, 900.00, 0.30, ['20 1-on-1 Live Lessons (up to 50m each)', 'Valid for 60 Days from purchase (resets after expiry)', 'Full calendar & tutor selection across all subjects', 'Maximum value & capstone progress tracking', 'Voucher & Spin-Wheel discount eligible at checkout', 'Priority administrative support & milestone certification readiness'], 0, 0, 1, 1, 6]
    ];
    const insertPlan = db.prepare(`
      INSERT OR IGNORE INTO subscription_plans
      (plan_key, name, tier_label, description, lessons_count, duration_days, duration_minutes, price_usd, commission_rate, features_json, is_trial, is_popular, is_suggested, is_active, sort_order)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const p of defaultPlans) {
      insertPlan.run(p[0], p[1], p[2], p[3], p[4], p[5], p[6], p[7], p[8], JSON.stringify(p[9]), p[10], p[11], p[12], p[13], p[14]);
    }

    // 4. Sync existing admin account into employees table cleanly (idempotent)
    const admins = db.prepare("SELECT id, name, email, avatar_url, created_at FROM users WHERE role = 'admin'").all();
    const insertEmp = db.prepare(`
      INSERT OR IGNORE INTO employees
      (user_id, employee_code, department, position_title, employee_role, permissions_json, notes, created_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const adm of admins) {
      const code = `EMP-ADM-${String(adm.id).padStart(3, '0')}`;
      insertEmp.run(
        adm.id,
        code,
        'Executive Administration',
        'Principal Platform Administrator',
        'super_admin',
        JSON.stringify(['messages', 'setup', 'employees', 'students', 'certifications', 'notifications', 'inquiries', 'finance', 'achievements', 'subscriptions', 'tutors', 'payments']),
        'Primary platform administrator account.',
        adm.id
      );
    }
  } catch (err) {
    console.warn('ensureAdminModulesSeedData warning:', err.message);
  }
}

// Automatically ensure account and seed data on startup
ensureAdminAccount();
ensureInquirySeedData();
ensureTutorLocations();
ensurePaymentSettings();
ensureAdminModulesSeedData();

function ensureTutorLocations() {
  try {
    const tutorLocationMap = [
      { name: 'Dr. Elena Vance', email: 'elena.vance@aviora.edu', country: 'United States', timezone: 'America/Los_Angeles' },
      { name: 'Prof. Marcus Sterling', email: 'marcus.sterling@aviora.edu', country: 'United States', timezone: 'America/New_York' },
      { name: 'Sarah Lin, M.Ed.', email: 'sarah.lin@aviora.edu', country: 'United States', timezone: 'America/New_York' },
      { name: 'Dr. Julian Morales', email: 'julian.morales@aviora.edu', country: 'United States', timezone: 'America/Los_Angeles' },
      { name: 'Aaliyah Chen', email: 'aaliyah.chen@aviora.edu', country: 'Canada', timezone: 'America/Toronto' },
      { name: 'David Rousseau', email: 'david.rousseau@aviora.edu', country: 'France', timezone: 'Europe/Paris' },
      { name: 'Dr. Clara Oswald', email: null, country: 'United Kingdom', timezone: 'Europe/London' },
      { name: 'Joshua Garcia', email: 'joshuagarcia@gmail.com', country: 'Philippines', timezone: 'Asia/Manila' }
    ];

    for (const loc of tutorLocationMap) {
      let u = null;
      if (loc.email) {
        u = db.prepare("SELECT id FROM users WHERE email = ?").get(loc.email);
      }
      if (!u && loc.name) {
        u = db.prepare("SELECT id FROM users WHERE name LIKE ?").get(`%${loc.name}%`);
      }
      if (u) {
        // Only set default seed location if country or timezone is not yet set, preserving user modifications permanently
        const existingProf = db.prepare("SELECT country, timezone FROM tutor_profiles WHERE user_id = ?").get(u.id);
        const existingUser = db.prepare("SELECT country FROM users WHERE id = ?").get(u.id);
        if (!existingUser?.country) {
          db.prepare("UPDATE users SET country = ? WHERE id = ?").run(loc.country, u.id);
        }
        if (!existingProf?.country || !existingProf?.timezone) {
          db.prepare("UPDATE tutor_profiles SET country = COALESCE(country, ?), timezone = COALESCE(timezone, ?) WHERE user_id = ?").run(loc.country, loc.timezone, u.id);
          db.prepare("UPDATE teacher_applications SET country = COALESCE(country, ?), timezone = COALESCE(timezone, ?) WHERE user_id = ?").run(loc.country, loc.timezone, u.id);
          db.prepare("UPDATE user_preferences SET country = COALESCE(country, ?), timezone = COALESCE(timezone, ?) WHERE user_id = ?").run(loc.country, loc.timezone, u.id);
        }
      }
    }
  } catch (err) {
    console.warn('ensureTutorLocations warning:', err);
  }
}


try {
  db.pragma('wal_checkpoint(TRUNCATE)');
} catch (e) { }

// ===================================================
// PERSISTENT REMOTE SNAPSHOT SYNC (Serverless Redeploys)
// Keeps SQLite records preserved across container restarts, warm instances & code pushes when configured.
// ===================================================
const REMOTE_SNAPSHOT_KEY = 'aviora:sqlite:snapshot:v1';
const REMOTE_REVISION_KEY = 'aviora:sqlite:snapshot:v1:rev';
const REMOTE_GIST_FILENAME = 'aviora-db-snapshot.gz.b64';
let _remoteHydratePromise = null;
let _remoteHydrateCompleted = false;
let _remoteFlushInFlight = null;
let _remoteFlushQueued = false;
let _localSyncedRevision = null;
let _localSnapshotDigest = null;
let _lastHydrateCheckAt = 0;
let _remoteHydrateSucceeded = false;
let _blobDisabledBySuspension = false;
let _blobSuspensionWarned = false;
let _pgPool = null;
let _pgPoolConnStr = null;
let _pgSchemaPromise = null;

function isBlobSuspendedError(err) {
  if (!err) return false;
  const msg = String(err.message || err || '');
  const name = String(err.name || '');
  const status = Number(err.statusCode || err.status || 0);
  return (
    name === 'BlobStoreSuspendedError'
    || /suspended|limits-exceeded|quota/i.test(msg)
    || status === 402
  );
}

function handleBlobFailure(err, contextLabel = 'Vercel Blob') {
  if (isBlobSuspendedError(err)) {
    _blobDisabledBySuspension = true;
    if (!_blobSuspensionWarned) {
      _blobSuspensionWarned = true;
      console.warn(`[Aviora DB] ${contextLabel}: store is suspended or over quota; disabling Blob remote sync and falling back.`);
    }
  }
}

function computeBufferSha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function getPostgresConnectionString() {
  return (
    process.env.DATABASE_URL_POOLED
    || process.env.POSTGRES_URL
    || process.env.DATABASE_URL
    || process.env.POSTGRES_PRISMA_URL
    || ''
  ).trim();
}

function getPgPool(connStr) {
  if (!PgPool || !connStr) return null;
  if (_pgPool && _pgPoolConnStr === connStr) return _pgPool;
  if (_pgPool) {
    try { _pgPool.end().catch(() => { }); } catch (e) { }
  }
  const useSsl = !/localhost|127\.0\.0\.1/i.test(connStr) || /sslmode=require/i.test(connStr);
  _pgPool = new PgPool({
    connectionString: connStr,
    max: 4,
    idleTimeoutMillis: 10000,
    connectionTimeoutMillis: 6000,
    ...(useSsl ? { ssl: { rejectUnauthorized: false } } : {})
  });
  _pgPool.on('error', (err) => {
    console.warn('[Aviora PG Pool] Idle client error notice:', err?.message || err);
  });
  _pgPoolConnStr = connStr;
  _pgSchemaPromise = null;
  return _pgPool;
}

async function ensurePgRemoteSchema(connStr) {
  const pool = getPgPool(connStr);
  if (!pool) return null;
  if (!_pgSchemaPromise) {
    _pgSchemaPromise = (async () => {
      await pool.query(`
        CREATE TABLE IF NOT EXISTS aviora_kv_store (
          key TEXT PRIMARY KEY,
          value_text TEXT NOT NULL,
          revision TEXT,
          updated_at BIGINT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS aviora_vroom_meta (
          room_key TEXT PRIMARY KEY,
          started_at TEXT,
          updated_at BIGINT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS aviora_vroom_participants (
          room_key TEXT NOT NULL,
          user_id BIGINT NOT NULL,
          payload_json TEXT NOT NULL,
          last_seen BIGINT NOT NULL,
          PRIMARY KEY (room_key, user_id)
        );
        CREATE TABLE IF NOT EXISTS aviora_vroom_signals (
          id BIGSERIAL PRIMARY KEY,
          room_key TEXT NOT NULL,
          from_user_id BIGINT NOT NULL,
          signal_json TEXT NOT NULL,
          ts_ms BIGINT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_pg_vroom_sig_room_ts ON aviora_vroom_signals(room_key, ts_ms, id);
        CREATE TABLE IF NOT EXISTS aviora_user_avatars (
          user_id BIGINT PRIMARY KEY,
          mime_type TEXT NOT NULL,
          image_data TEXT NOT NULL,
          file_size INTEGER NOT NULL,
          version_tag TEXT NOT NULL,
          blob_url TEXT,
          updated_at BIGINT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS aviora_messages (
          msg_key TEXT PRIMARY KEY,
          sqlite_id BIGINT,
          conversation_id TEXT,
          sender_id BIGINT,
          receiver_id BIGINT NOT NULL,
          sender_name TEXT,
          sender_email TEXT,
          subject TEXT,
          content TEXT NOT NULL,
          status TEXT DEFAULT 'sent',
          delivered_at TEXT,
          read_at TEXT,
          is_read INTEGER DEFAULT 0,
          attachment_url TEXT,
          attachment_name TEXT,
          attachment_type TEXT,
          attachment_size TEXT,
          created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_pg_messages_conv ON aviora_messages(conversation_id, created_at);
        CREATE TABLE IF NOT EXISTS aviora_users (
          email_key TEXT PRIMARY KEY,
          sqlite_id BIGINT,
          name TEXT NOT NULL,
          email TEXT NOT NULL,
          password_hash TEXT,
          role TEXT NOT NULL,
          phone TEXT,
          avatar_url TEXT,
          country TEXT,
          timezone TEXT,
          status TEXT DEFAULT 'active',
          created_at TEXT
        );
      `);
      return pool;
    })().catch((err) => {
      _pgSchemaPromise = null;
      throw err;
    });
  }
  return _pgSchemaPromise;
}

function getRemoteSyncProvider() {
  const upstashUrl = (process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || '').trim().replace(/\/+$/, '');
  const upstashToken = (process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN || '').trim();
  if (upstashUrl && upstashToken) {
    return { type: 'upstash', url: upstashUrl, token: upstashToken };
  }
  const pgConnStr = getPostgresConnectionString();
  if (pgConnStr && PgPool) {
    return { type: 'postgres', connectionString: pgConnStr };
  }
  const gistId = (process.env.AVIORA_GITHUB_GIST_ID || '').trim();
  const gistToken = (process.env.AVIORA_GITHUB_TOKEN || '').trim();
  if (gistId && gistToken) {
    return { type: 'gist', gistId, token: gistToken };
  }
  const syncUrl = (process.env.AVIORA_DB_SYNC_URL || '').trim();
  if (syncUrl) {
    return { type: 'http', url: syncUrl, token: (process.env.AVIORA_DB_SYNC_TOKEN || '').trim() };
  }
  const blobToken = (process.env.BLOB_READ_WRITE_TOKEN || '').trim();
  if (!_blobDisabledBySuspension && blobToken && vercelBlob && typeof vercelBlob.put === 'function' && typeof vercelBlob.list === 'function') {
    return { type: 'blob', token: blobToken };
  }
  return null;
}

function isBlobStorageConfigured() {
  return Boolean(!_blobDisabledBySuspension && (process.env.BLOB_READ_WRITE_TOKEN || '').trim() && vercelBlob && typeof vercelBlob.put === 'function');
}

function isRemoteDbSyncConfigured() {
  return Boolean(getRemoteSyncProvider()) && (isVercel || process.env.FORCE_REMOTE_DB_SYNC === 'true');
}

if (isVercel && !isRemoteDbSyncConfigured() && !customDbPath && !customDataDir) {
  console.warn('[Aviora DB] Running in Vercel serverless /tmp without persistent remote DB sync configured. Configure UPSTASH_REDIS_REST_URL/TOKEN, KV_REST_API_URL/TOKEN, POSTGRES_URL/DATABASE_URL, AVIORA_GITHUB_GIST_ID/TOKEN, or AVIORA_DB_SYNC_URL to persist registered accounts across deployments and cold starts.');
}

// ===================================================
// ATOMIC PER-ROOM REALTIME SYNC (Signals, Presence & Timer Start)
// Prevents slow full-SQLite blob overwrites during concurrent WebRTC signaling & heartbeats.
// ===================================================
async function upstashPipeline(provider, commands) {
  if (!provider || provider.type !== 'upstash' || typeof fetch !== 'function' || !Array.isArray(commands) || commands.length === 0) {
    return null;
  }
  const res = await fetch(`${provider.url}/pipeline`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${provider.token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(commands)
  });
  if (!res.ok) return null;
  return await res.json().catch(() => null);
}

async function syncRemoteRoomStartTimestamp(roomKey, candidateStartIso = null) {
  if (!isRemoteDbSyncConfigured()) return candidateStartIso || null;
  const provider = getRemoteSyncProvider();
  if (!provider) return candidateStartIso || null;
  const key = String(roomKey);

  try {
    if (provider.type === 'upstash') {
      const rKey = `aviora:vroom:${key}:started_at`;
      if (candidateStartIso) {
        await upstashPipeline(provider, [
          ['SET', rKey, String(candidateStartIso), 'NX'],
          ['EXPIRE', rKey, 86400]
        ]);
      }
      const res = await upstashPipeline(provider, [['GET', rKey]]);
      const val = Array.isArray(res) && res[0]?.result ? String(res[0].result) : null;
      return val || candidateStartIso || null;
    }

    if (provider.type === 'postgres') {
      const pool = await ensurePgRemoteSchema(provider.connectionString);
      if (candidateStartIso) {
        await pool.query(
          `INSERT INTO aviora_vroom_meta (room_key, started_at, updated_at)
           VALUES ($1, $2, $3)
           ON CONFLICT (room_key) DO NOTHING`,
          [key, String(candidateStartIso), Date.now()]
        );
      }
      const r = await pool.query('SELECT started_at FROM aviora_vroom_meta WHERE room_key = $1 LIMIT 1', [key]);
      return r.rows?.[0]?.started_at || candidateStartIso || null;
    }

    if (provider.type === 'blob' && vercelBlob && typeof vercelBlob.list === 'function') {
      const prefix = `room-rt/${key}/meta-started.json`;
      const listed = await vercelBlob.list({ prefix, token: provider.token, limit: 5 }).catch((e) => { handleBlobFailure(e, 'Blob list'); return null; });
      if (_blobDisabledBySuspension) return candidateStartIso || null;
      const existing = Array.isArray(listed?.blobs) ? listed.blobs.find(b => b.pathname === prefix) : null;
      let existingIso = null;
      if (existing?.url) {
        const resp = await fetch(`${existing.url}?cb=${Date.now()}`, { cache: 'no-store' }).catch(() => null);
        if (resp && resp.ok) {
          const parsed = await resp.json().catch(() => null);
          if (parsed && parsed.roomStartedAt) existingIso = String(parsed.roomStartedAt);
        }
      }
      if (existingIso) {
        if (candidateStartIso) {
          const exMs = Date.parse(existingIso);
          const candMs = Date.parse(candidateStartIso);
          if (!Number.isNaN(candMs) && !Number.isNaN(exMs) && candMs < exMs) {
            await vercelBlob.put(prefix, JSON.stringify({ roomStartedAt: candidateStartIso }), {
              access: 'public', token: provider.token, contentType: 'application/json',
              addRandomSuffix: false, allowOverwrite: true, cacheControlMaxAge: 0
            }).catch((e) => { handleBlobFailure(e, 'Blob put'); });
            return candidateStartIso;
          }
        }
        return existingIso;
      }
      if (candidateStartIso) {
        await vercelBlob.put(prefix, JSON.stringify({ roomStartedAt: candidateStartIso }), {
          access: 'public', token: provider.token, contentType: 'application/json',
          addRandomSuffix: false, allowOverwrite: true, cacheControlMaxAge: 0
        }).catch((e) => { handleBlobFailure(e, 'Blob put'); });
        return candidateStartIso;
      }
    }
  } catch (e) {
    handleBlobFailure(e, 'syncRemoteRoomStartTimestamp');
  }
  return candidateStartIso || null;
}

async function syncRemoteRoomParticipant(roomKey, participantRecord) {
  if (!isRemoteDbSyncConfigured() || !participantRecord) return false;
  const provider = getRemoteSyncProvider();
  if (!provider) return false;
  const key = String(roomKey);
  const uid = String(participantRecord.userId);

  try {
    if (provider.type === 'upstash') {
      const hKey = `aviora:vroom:${key}:parts`;
      await upstashPipeline(provider, [
        ['HSET', hKey, uid, JSON.stringify(participantRecord)],
        ['EXPIRE', hKey, 86400]
      ]);
      return true;
    }
    if (provider.type === 'postgres') {
      const pool = await ensurePgRemoteSchema(provider.connectionString);
      await pool.query(
        `INSERT INTO aviora_vroom_participants (room_key, user_id, payload_json, last_seen)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (room_key, user_id) DO UPDATE SET
           payload_json = EXCLUDED.payload_json,
           last_seen = EXCLUDED.last_seen`,
        [key, Number(uid), JSON.stringify(participantRecord), Number(participantRecord.lastSeen || Date.now())]
      );
      return true;
    }
    if (provider.type === 'blob' && vercelBlob && typeof vercelBlob.put === 'function') {
      const putRes = await vercelBlob.put(`room-rt/${key}/part-${uid}.json`, JSON.stringify(participantRecord), {
        access: 'public',
        token: provider.token,
        contentType: 'application/json',
        addRandomSuffix: false,
        allowOverwrite: true,
        cacheControlMaxAge: 0
      });
      return Boolean(putRes && putRes.url);
    }
  } catch (e) {
    handleBlobFailure(e, 'syncRemoteRoomParticipant');
  }
  return false;
}

async function fetchRemoteRoomParticipants(roomKey, ttlMs = 15000) {
  if (!isRemoteDbSyncConfigured()) return null;
  const provider = getRemoteSyncProvider();
  if (!provider) return null;
  const key = String(roomKey);
  const cutoff = Date.now() - ttlMs;

  try {
    if (provider.type === 'upstash') {
      const hKey = `aviora:vroom:${key}:parts`;
      const res = await upstashPipeline(provider, [['HGETALL', hKey]]);
      const arr = Array.isArray(res) && Array.isArray(res[0]?.result) ? res[0].result : null;
      if (!arr) return [];
      const out = [];
      const expired = [];
      for (let i = 0; i < arr.length; i += 2) {
        const field = arr[i];
        try {
          const parsed = JSON.parse(arr[i + 1]);
          if (parsed && Number(parsed.lastSeen) >= cutoff) out.push(parsed);
          else expired.push(field);
        } catch (e) { }
      }
      if (expired.length > 0) {
        upstashPipeline(provider, [['HDEL', hKey, ...expired]]).catch(() => { });
      }
      return out;
    }
    if (provider.type === 'postgres') {
      const pool = await ensurePgRemoteSchema(provider.connectionString);
      await pool.query('DELETE FROM aviora_vroom_participants WHERE room_key = $1 AND last_seen < $2', [key, cutoff]);
      const r = await pool.query('SELECT payload_json FROM aviora_vroom_participants WHERE room_key = $1', [key]);
      const out = [];
      for (const row of r.rows || []) {
        try {
          const parsed = JSON.parse(row.payload_json);
          if (parsed && Number(parsed.lastSeen) >= cutoff) out.push(parsed);
        } catch (e) { }
      }
      return out;
    }
    if (provider.type === 'blob' && vercelBlob && typeof vercelBlob.list === 'function') {
      const listed = await vercelBlob.list({ prefix: `room-rt/${key}/part-`, token: provider.token, limit: 20 });
      if (_blobDisabledBySuspension) return null;
      const blobs = Array.isArray(listed?.blobs) ? listed.blobs : [];
      if (blobs.length === 0) return [];
      const settled = await Promise.all(blobs.map(async (b) => {
        try {
          const resp = await fetch(`${b.url}?cb=${Date.now()}`, { cache: 'no-store' });
          if (!resp.ok) return null;
          return await resp.json();
        } catch (e) { return null; }
      }));
      return settled.filter(p => p && Number(p.lastSeen) >= cutoff);
    }
  } catch (e) {
    handleBlobFailure(e, 'fetchRemoteRoomParticipants');
  }
  return null;
}

async function deleteRemoteRoomParticipant(roomKey, userId) {
  if (!isRemoteDbSyncConfigured()) return;
  const provider = getRemoteSyncProvider();
  if (!provider) return;
  const key = String(roomKey);
  const uid = String(userId);
  try {
    if (provider.type === 'upstash') {
      await upstashPipeline(provider, [['HDEL', `aviora:vroom:${key}:parts`, uid]]);
    } else if (provider.type === 'postgres') {
      const pool = await ensurePgRemoteSchema(provider.connectionString);
      await pool.query('DELETE FROM aviora_vroom_participants WHERE room_key = $1 AND user_id = $2', [key, Number(uid)]);
    } else if (provider.type === 'blob' && vercelBlob && typeof vercelBlob.list === 'function' && typeof vercelBlob.del === 'function') {
      const pathTarget = `room-rt/${key}/part-${uid}.json`;
      const listed = await vercelBlob.list({ prefix: pathTarget, token: provider.token, limit: 5 }).catch((e) => { handleBlobFailure(e, 'Blob list'); return null; });
      const urls = (listed?.blobs || []).filter(b => b.pathname === pathTarget).map(b => b.url).filter(Boolean);
      if (urls.length > 0) await vercelBlob.del(urls, { token: provider.token }).catch((e) => { handleBlobFailure(e, 'Blob del'); });
    }
  } catch (e) {
    handleBlobFailure(e, 'deleteRemoteRoomParticipant');
  }
}

async function pushRemoteRoomSignal(roomKey, fromUserId, signal, fallbackTs) {
  if (!isRemoteDbSyncConfigured()) return fallbackTs;
  const provider = getRemoteSyncProvider();
  if (!provider) return fallbackTs;
  const key = String(roomKey);
  const uid = Number(fromUserId);

  try {
    if (provider.type === 'upstash') {
      const lKey = `aviora:vroom:${key}:sigs`;
      const seqKey = `aviora:vroom:${key}:seq`;
      const incrRes = await upstashPipeline(provider, [['INCR', seqKey], ['EXPIRE', seqKey, 86400]]);
      const seqOffset = Array.isArray(incrRes) && incrRes[0]?.result ? Number(incrRes[0].result) : 0;
      const ts = Math.max(Date.now(), (fallbackTs || 0)) * 1000 + (seqOffset % 1000);
      const entry = JSON.stringify({ fromId: uid, signal: signal || {}, timestamp: ts });
      await upstashPipeline(provider, [
        ['RPUSH', lKey, entry],
        ['LTRIM', lKey, -200, -1],
        ['EXPIRE', lKey, 86400]
      ]);
      return ts;
    }

    if (provider.type === 'postgres') {
      const pool = await ensurePgRemoteSchema(provider.connectionString);
      const baseTs = Math.max(Date.now(), Number(fallbackTs) || 0);
      const ins = await pool.query(
        `INSERT INTO aviora_vroom_signals (room_key, from_user_id, signal_json, ts_ms)
         VALUES (
           $1, $2, $3,
           GREATEST($4::bigint, COALESCE((SELECT MAX(ts_ms) + 1 FROM aviora_vroom_signals WHERE room_key = $1), 0))
         )
         RETURNING ts_ms`,
        [key, uid, JSON.stringify(signal || {}), baseTs]
      );
      await pool.query(
        `DELETE FROM aviora_vroom_signals
         WHERE room_key = $1 AND id NOT IN (
           SELECT id FROM aviora_vroom_signals WHERE room_key = $1 ORDER BY ts_ms DESC, id DESC LIMIT 200
         )`,
        [key]
      ).catch(() => { });
      return ins.rows?.[0]?.ts_ms ? Number(ins.rows[0].ts_ms) : baseTs;
    }

    if (provider.type === 'blob' && vercelBlob && typeof vercelBlob.put === 'function') {
      const ts = Math.max(Date.now(), Number(fallbackTs) || 0);
      const rand = crypto.randomBytes(3).toString('hex');
      const evPath = `room-rt/${key}/ev-${String(ts).padStart(16, '0')}-${uid}-${rand}.json`;
      await vercelBlob.put(evPath, JSON.stringify({ fromId: uid, signal: signal || {}, timestamp: ts }), {
        access: 'public',
        token: provider.token,
        contentType: 'application/json',
        addRandomSuffix: false,
        cacheControlMaxAge: 0
      });
      return ts;
    }
  } catch (e) {
    handleBlobFailure(e, 'pushRemoteRoomSignal');
  }
  return fallbackTs;
}

async function fetchRemoteRoomSignalsSince(roomKey, viewerUserId, sinceMs) {
  if (!isRemoteDbSyncConfigured()) return null;
  const provider = getRemoteSyncProvider();
  if (!provider) return null;
  const key = String(roomKey);
  const uid = Number(viewerUserId);
  const cutoff = Number(sinceMs) || 0;

  try {
    if (provider.type === 'upstash') {
      const res = await upstashPipeline(provider, [['LRANGE', `aviora:vroom:${key}:sigs`, 0, -1]]);
      const list = Array.isArray(res) && Array.isArray(res[0]?.result) ? res[0].result : [];
      const out = [];
      for (const raw of list) {
        try {
          const item = JSON.parse(raw);
          if (item && Number(item.fromId) !== uid && Number(item.timestamp) > cutoff) {
            out.push(item);
          }
        } catch (e) { }
      }
      out.sort((a, b) => a.timestamp - b.timestamp);
      return out;
    }

    if (provider.type === 'postgres') {
      const pool = await ensurePgRemoteSchema(provider.connectionString);
      const r = await pool.query(
        `SELECT from_user_id, signal_json, ts_ms
         FROM aviora_vroom_signals
         WHERE room_key = $1 AND from_user_id != $2 AND ts_ms > $3
         ORDER BY ts_ms ASC, id ASC`,
        [key, uid, cutoff]
      );
      return (r.rows || []).map((row) => {
        let parsed = {};
        try { parsed = JSON.parse(row.signal_json); } catch (e) { }
        return {
          fromId: Number(row.from_user_id),
          signal: parsed,
          timestamp: Number(row.ts_ms)
        };
      });
    }

    if (provider.type === 'blob' && vercelBlob && typeof vercelBlob.list === 'function') {
      const listed = await vercelBlob.list({ prefix: `room-rt/${key}/ev-`, token: provider.token, limit: 200 });
      if (_blobDisabledBySuspension) return null;
      const blobs = (Array.isArray(listed?.blobs) ? listed.blobs : []).filter((b) => {
        const m = String(b.pathname || '').match(/\/ev-(\d+)-(\d+)-[a-f0-9]+\.json$/i);
        if (!m) return false;
        const evTs = Number(m[1]);
        const fromUid = Number(m[2]);
        return fromUid !== uid && evTs > cutoff;
      });
      if (blobs.length === 0) return [];
      const settled = await Promise.all(blobs.map(async (b) => {
        try {
          const resp = await fetch(`${b.url}?cb=${Date.now()}`, { cache: 'no-store' });
          if (!resp.ok) return null;
          return await resp.json();
        } catch (e) { return null; }
      }));
      return settled
        .filter(item => item && Number(item.fromId) !== uid && Number(item.timestamp) > cutoff)
        .sort((a, b) => a.timestamp - b.timestamp);
    }
  } catch (e) {
    handleBlobFailure(e, 'fetchRemoteRoomSignalsSince');
  }
  return null;
}

async function clearRemoteRoomRealtimeState(roomKey) {
  if (!isRemoteDbSyncConfigured()) return;
  const provider = getRemoteSyncProvider();
  if (!provider) return;
  const key = String(roomKey);
  try {
    if (provider.type === 'upstash') {
      await upstashPipeline(provider, [[
        'DEL',
        `aviora:vroom:${key}:sigs`,
        `aviora:vroom:${key}:parts`,
        `aviora:vroom:${key}:seq`,
        `aviora:vroom:${key}:started_at`
      ]]);
    } else if (provider.type === 'postgres') {
      const pool = await ensurePgRemoteSchema(provider.connectionString);
      await pool.query('DELETE FROM aviora_vroom_signals WHERE room_key = $1', [key]);
      await pool.query('DELETE FROM aviora_vroom_participants WHERE room_key = $1', [key]);
      await pool.query('DELETE FROM aviora_vroom_meta WHERE room_key = $1', [key]);
    } else if (provider.type === 'blob' && vercelBlob && typeof vercelBlob.list === 'function' && typeof vercelBlob.del === 'function') {
      const listed = await vercelBlob.list({ prefix: `room-rt/${key}/`, token: provider.token, limit: 250 }).catch((e) => { handleBlobFailure(e, 'Blob list'); return null; });
      const urls = (listed?.blobs || []).map(b => b.url).filter(Boolean);
      if (urls.length > 0) await vercelBlob.del(urls, { token: provider.token }).catch((e) => { handleBlobFailure(e, 'Blob del'); });
    }
  } catch (e) {
    handleBlobFailure(e, 'clearRemoteRoomRealtimeState');
  }
}

async function fetchRemoteSnapshotRevision(provider) {
  if (!provider || typeof fetch !== 'function') return null;
  if (provider.type === 'upstash') {
    const res = await fetch(provider.url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${provider.token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(['GET', REMOTE_REVISION_KEY])
    });
    if (!res.ok) return null;
    const data = await res.json().catch(() => null);
    return (data && data.result && typeof data.result === 'string') ? data.result : null;
  }
  if (provider.type === 'postgres') {
    const pool = await ensurePgRemoteSchema(provider.connectionString);
    const r = await pool.query('SELECT revision FROM aviora_kv_store WHERE key = $1 LIMIT 1', [REMOTE_SNAPSHOT_KEY]);
    return r.rows?.[0]?.revision || null;
  }
  if (provider.type === 'blob' && vercelBlob && typeof vercelBlob.list === 'function') {
    const listed = await vercelBlob.list({ prefix: 'db/aviora-snapshot-', token: provider.token, limit: 25 }).catch((e) => { handleBlobFailure(e, 'Blob list'); return null; });
    const blobs = Array.isArray(listed?.blobs) ? listed.blobs : [];
    if (blobs.length === 0) return null;
    blobs.sort((a, b) => String(b.pathname || '').localeCompare(String(a.pathname || '')));
    return blobs[0].pathname || null;
  }
  return null;
}

async function fetchRemoteSnapshotBuffer(provider) {
  if (!provider || typeof fetch !== 'function') return null;
  if (provider.type === 'upstash') {
    let remoteRev = null;
    try {
      const pipeRes = await fetch(`${provider.url}/pipeline`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${provider.token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify([
          ['GET', REMOTE_SNAPSHOT_KEY],
          ['GET', REMOTE_REVISION_KEY]
        ])
      });
      if (pipeRes.ok) {
        const pipeData = await pipeRes.json().catch(() => null);
        if (Array.isArray(pipeData) && pipeData[0]?.result && typeof pipeData[0].result === 'string') {
          remoteRev = (pipeData[1]?.result && typeof pipeData[1].result === 'string') ? pipeData[1].result : null;
          return {
            buffer: zlib.gunzipSync(Buffer.from(pipeData[0].result, 'base64')),
            revision: remoteRev
          };
        }
      }
    } catch (e) { }

    const res = await fetch(provider.url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${provider.token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(['GET', REMOTE_SNAPSHOT_KEY])
    });
    if (!res.ok) return null;
    const data = await res.json().catch(() => null);
    if (!data || !data.result || typeof data.result !== 'string') return null;
    return {
      buffer: zlib.gunzipSync(Buffer.from(data.result, 'base64')),
      revision: remoteRev
    };
  }
  if (provider.type === 'postgres') {
    const pool = await ensurePgRemoteSchema(provider.connectionString);
    const r = await pool.query('SELECT value_text, revision FROM aviora_kv_store WHERE key = $1 LIMIT 1', [REMOTE_SNAPSHOT_KEY]);
    const row = r.rows?.[0];
    if (!row || !row.value_text) return null;
    return {
      buffer: zlib.gunzipSync(Buffer.from(row.value_text, 'base64')),
      revision: row.revision || null
    };
  }
  if (provider.type === 'gist') {
    const res = await fetch(`https://api.github.com/gists/${encodeURIComponent(provider.gistId)}`, {
      headers: {
        Authorization: `Bearer ${provider.token}`,
        Accept: 'application/vnd.github+json',
        'User-Agent': 'AvioraEducation'
      }
    });
    if (!res.ok) return null;
    const gist = await res.json().catch(() => null);
    const fileObj = gist?.files?.[REMOTE_GIST_FILENAME];
    if (!fileObj || !fileObj.content) return null;
    return {
      buffer: zlib.gunzipSync(Buffer.from(String(fileObj.content).trim(), 'base64')),
      revision: gist.updated_at || null
    };
  }
  if (provider.type === 'http') {
    const headers = {};
    if (provider.token) headers.Authorization = `Bearer ${provider.token}`;
    const res = await fetch(provider.url, { method: 'GET', headers });
    if (!res.ok) return null;
    const ctype = String(res.headers.get('content-type') || '').toLowerCase();
    if (ctype.includes('application/json')) {
      const json = await res.json().catch(() => null);
      if (!json || !json.snapshot_gz_b64) return null;
      return {
        buffer: zlib.gunzipSync(Buffer.from(String(json.snapshot_gz_b64), 'base64')),
        revision: json.revision || json.updated_at || null
      };
    }
    const raw = Buffer.from(await res.arrayBuffer());
    const buf = (raw.length >= 2 && raw[0] === 0x1f && raw[1] === 0x8b)
      ? zlib.gunzipSync(raw)
      : raw;
    return {
      buffer: buf,
      revision: res.headers.get('etag') || res.headers.get('x-snapshot-revision') || null
    };
  }
  if (provider.type === 'blob' && vercelBlob && typeof vercelBlob.list === 'function') {
    const listed = await vercelBlob.list({ prefix: 'db/aviora-snapshot-', token: provider.token, limit: 25 }).catch(() => null);
    const blobs = Array.isArray(listed?.blobs) ? listed.blobs : [];
    if (blobs.length === 0) return null;
    blobs.sort((a, b) => String(b.pathname || '').localeCompare(String(a.pathname || '')));
    const latest = blobs[0];
    if (!latest || !latest.url) return null;
    const res = await fetch(latest.url, { method: 'GET' });
    if (!res.ok) return null;
    const raw = Buffer.from(await res.arrayBuffer());
    const buf = (raw.length >= 2 && raw[0] === 0x1f && raw[1] === 0x8b)
      ? zlib.gunzipSync(raw)
      : raw;
    return {
      buffer: buf,
      revision: latest.pathname || (latest.uploadedAt ? String(latest.uploadedAt) : null)
    };
  }
  return null;
}

async function uploadRemoteSnapshotBuffer(provider, gzBuffer, revision) {
  if (!provider || typeof fetch !== 'function') return false;
  const b64 = gzBuffer.toString('base64');
  if (provider.type === 'upstash') {
    try {
      const pipeRes = await fetch(`${provider.url}/pipeline`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${provider.token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify([
          ['SET', REMOTE_SNAPSHOT_KEY, b64],
          ['SET', REMOTE_REVISION_KEY, revision]
        ])
      });
      if (pipeRes.ok) return true;
    } catch (e) { }

    const res = await fetch(provider.url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${provider.token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(['SET', REMOTE_SNAPSHOT_KEY, b64])
    });
    if (!res.ok) return false;
    await fetch(provider.url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${provider.token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(['SET', REMOTE_REVISION_KEY, revision])
    }).catch(() => { });
    return true;
  }
  if (provider.type === 'gist') {
    const res = await fetch(`https://api.github.com/gists/${encodeURIComponent(provider.gistId)}`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${provider.token}`,
        Accept: 'application/vnd.github+json',
        'Content-Type': 'application/json',
        'User-Agent': 'AvioraEducation'
      },
      body: JSON.stringify({
        files: {
          [REMOTE_GIST_FILENAME]: { content: b64 }
        }
      })
    });
    return res.ok;
  }
  if (provider.type === 'http') {
    const headers = { 'Content-Type': 'application/json' };
    if (provider.token) headers.Authorization = `Bearer ${provider.token}`;
    const res = await fetch(provider.url, {
      method: 'PUT',
      headers,
      body: JSON.stringify({
        snapshot_gz_b64: b64,
        revision,
        updated_at: new Date().toISOString()
      })
    });
    return res.ok;
  }
  if (provider.type === 'postgres') {
    const pool = await ensurePgRemoteSchema(provider.connectionString);
    await pool.query(
      `INSERT INTO aviora_kv_store (key, value_text, revision, updated_at)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (key) DO UPDATE SET
         value_text = EXCLUDED.value_text,
         revision = EXCLUDED.revision,
         updated_at = EXCLUDED.updated_at`,
      [REMOTE_SNAPSHOT_KEY, b64, revision, Date.now()]
    );
    return true;
  }
  if (provider.type === 'blob' && vercelBlob && typeof vercelBlob.put === 'function') {
    const stamp = `${String(Date.now()).padStart(15, '0')}-${crypto.randomBytes(3).toString('hex')}`;
    const snapPathname = `db/aviora-snapshot-${stamp}.gz`;
    let putRes = null;
    try {
      putRes = await vercelBlob.put(snapPathname, gzBuffer, {
        access: 'public',
        token: provider.token,
        contentType: 'application/gzip',
        addRandomSuffix: false
      });
    } catch (e) {
      handleBlobFailure(e, 'uploadRemoteSnapshotBuffer');
      throw e;
    }
    if (!putRes || !putRes.url) return false;
    try {
      if (typeof vercelBlob.list === 'function' && typeof vercelBlob.del === 'function') {
        const listed = await vercelBlob.list({ prefix: 'db/aviora-snapshot-', token: provider.token, limit: 50 });
        const blobs = Array.isArray(listed?.blobs) ? listed.blobs : [];
        if (blobs.length > 3) {
          blobs.sort((a, b) => String(b.pathname || '').localeCompare(String(a.pathname || '')));
          const oldUrls = blobs.slice(3).map(b => b.url).filter(Boolean);
          if (oldUrls.length > 0) await vercelBlob.del(oldUrls, { token: provider.token }).catch(() => { });
        }
      }
    } catch (e) { }
    return true;
  }
  return false;
}

function ensureStephanieManaloApproved() {
  try {
    const candidates = _db.prepare(`
      SELECT ta.*, u.name, u.email, u.role, u.status AS user_status, u.country AS user_country
      FROM teacher_applications ta
      JOIN users u ON u.id = ta.user_id
      WHERE LOWER(u.name) LIKE '%stephanie%manalo%'
         OR (LOWER(u.name) LIKE '%stephanie%' AND LOWER(u.email) LIKE '%manalo%')
      ORDER BY ta.id DESC
    `).all();

    for (const app of candidates) {
      const currentStatus = String(app.status || '').toLowerCase();
      if (currentStatus === 'pending' || currentStatus === 'under_review') {
        _db.prepare(`
          UPDATE teacher_applications
          SET status = 'approved',
              interview_status = CASE WHEN interview_status = 'scheduled' THEN 'completed' ELSE COALESCE(interview_status, 'completed') END,
              admin_notes = COALESCE(NULLIF(admin_notes, ''), 'Application requirements verified and approved.'),
              reviewed_at = COALESCE(reviewed_at, CURRENT_TIMESTAMP),
              updated_at = CURRENT_TIMESTAMP
          WHERE id = ?
        `).run(app.id);

        _db.prepare(`
          UPDATE users
          SET status = 'active',
              updated_at = CURRENT_TIMESTAMP
          WHERE id = ?
        `).run(app.user_id);

        const existingTutor = _db.prepare('SELECT id FROM tutor_profiles WHERE user_id = ?').get(app.user_id);
        if (existingTutor) {
          _db.prepare(`
            UPDATE tutor_profiles
            SET application_id = COALESCE(?, application_id),
                headline = COALESCE(?, headline),
                bio = COALESCE(?, bio),
                highest_degree = COALESCE(?, highest_degree),
                institution = COALESCE(?, institution),
                years_experience = COALESCE(?, years_experience),
                subjects = COALESCE(?, subjects),
                subject_rates = COALESCE(?, subject_rates),
                grade_levels = COALESCE(?, grade_levels),
                hourly_rate = COALESCE(?, hourly_rate),
                rate_currency = COALESCE(?, rate_currency),
                country = COALESCE(?, country),
                timezone = COALESCE(?, timezone),
                availability_schedule = COALESCE(?, availability_schedule),
                is_active = 1,
                updated_at = CURRENT_TIMESTAMP
            WHERE user_id = ?
          `).run(
            app.id, app.headline, app.bio, app.highest_degree, app.institution,
            app.years_experience, app.subjects, app.subject_rates, app.grade_levels,
            app.hourly_rate, app.rate_currency, app.country || app.user_country || 'Philippines',
            app.timezone, app.availability_schedule, app.user_id
          );
        } else {
          _db.prepare(`
            INSERT INTO tutor_profiles (
              user_id, application_id, headline, bio, highest_degree,
              institution, years_experience, subjects, subject_rates, grade_levels,
              hourly_rate, rate_currency, country, timezone,
              rating, reviews_count, total_sessions,
              availability_schedule, is_featured, is_active
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 5.0, 0, 0, ?, 0, 1)
          `).run(
            app.user_id, app.id, app.headline || 'Aviora Educator', app.bio || '',
            app.highest_degree || '', app.institution || '', app.years_experience || 0,
            app.subjects || '[]', app.subject_rates || '{}', app.grade_levels || '[]',
            app.hourly_rate || 50, app.rate_currency || 'USD',
            app.country || app.user_country || 'Philippines',
            app.timezone || 'Asia/Manila', app.availability_schedule || '{}'
          );
        }

        try {
          const hasNotif = _db.prepare("SELECT id FROM notifications WHERE user_id = ? AND type = 'approval' LIMIT 1").get(app.user_id);
          if (!hasNotif) {
            _db.prepare(`
              INSERT INTO notifications (user_id, title, message, type, link)
              VALUES (?, 'Application Approved! Welcome to Aviora Education', 'Congratulations! Your tutor application has been reviewed and approved. All features are now accessible: you can begin operations, accept student bookings, and conduct classes. Your tutor profile is now live in the Aviora directory.', 'approval', '#teacher-dashboard')
            `).run(app.user_id);
          }
        } catch (e) { }
      }
    }
  } catch (err) {
    console.warn('[Aviora DB] ensureStephanieManaloApproved notice:', err.message);
  }
}

function pruneAccountsExceptKrystelAndStephanie() {
  try {
    _db.exec(`
      CREATE TABLE IF NOT EXISTS system_migrations (
        key TEXT PRIMARY KEY,
        applied_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
    `);
    const migrationKey = 'prune_to_krystel_and_stephanie_v1';
    const alreadyApplied = _db.prepare('SELECT key FROM system_migrations WHERE key = ?').get(migrationKey);
    if (alreadyApplied) return;

    const toRemove = _db.prepare(`
      SELECT id, role, name, email FROM users
      WHERE (role = 'student' AND LOWER(TRIM(name)) != 'krystel comia' AND LOWER(TRIM(email)) != 'comiakrystel65@gmail.com')
         OR (role IN ('tutor', 'teacher') AND LOWER(TRIM(name)) NOT LIKE '%stephanie manalo%' AND LOWER(TRIM(email)) != 'snmanalo26@gmail.com')
    `).all();

    if (toRemove.length > 0) {
      const ids = toRemove.map(u => Number(u.id)).filter(Boolean);
      const ph = ids.map(() => '?').join(', ');

      _db.pragma('foreign_keys = OFF');
      try {
        _db.transaction(() => {
          const safeRun = (sql, params) => {
            try { _db.prepare(sql).run(...params); } catch (e) { }
          };
          safeRun(`DELETE FROM student_profiles WHERE user_id IN (${ph})`, ids);
          safeRun(`DELETE FROM tutor_profiles WHERE user_id IN (${ph})`, ids);
          safeRun(`DELETE FROM teacher_applications WHERE user_id IN (${ph})`, ids);
          safeRun(`DELETE FROM tutoring_requests WHERE student_id IN (${ph}) OR tutor_id IN (${ph})`, [...ids, ...ids]);
          safeRun(`DELETE FROM student_subscriptions WHERE user_id IN (${ph})`, ids);
          safeRun(`DELETE FROM paypal_payments WHERE student_id IN (${ph})`, ids);
          safeRun(`DELETE FROM invoices WHERE student_id IN (${ph})`, ids);
          safeRun(`DELETE FROM messages WHERE sender_id IN (${ph}) OR receiver_id IN (${ph})`, [...ids, ...ids]);
          safeRun(`DELETE FROM notifications WHERE user_id IN (${ph})`, ids);
          safeRun(`DELETE FROM voucher_redemptions WHERE student_id IN (${ph})`, ids);
          safeRun(`DELETE FROM tutor_occupied_slots WHERE tutor_id IN (${ph})`, ids);
          safeRun(`DELETE FROM student_occupied_slots WHERE student_id IN (${ph})`, ids);
          safeRun(`DELETE FROM tutor_date_notes WHERE tutor_id IN (${ph})`, ids);
          safeRun(`DELETE FROM buddy_messages WHERE sender_id IN (${ph})`, ids);
          safeRun(`DELETE FROM buddy_sessions WHERE student1_id IN (${ph}) OR student2_id IN (${ph}) OR tutor_id IN (${ph})`, [...ids, ...ids, ...ids]);
          safeRun(`DELETE FROM oauth_linked_accounts WHERE user_id IN (${ph})`, ids);
          safeRun(`DELETE FROM user_preferences WHERE user_id IN (${ph})`, ids);
          safeRun(`DELETE FROM reviews WHERE student_id IN (${ph}) OR tutor_id IN (${ph})`, [...ids, ...ids]);
          safeRun(`DELETE FROM user_avatars WHERE user_id IN (${ph})`, ids);
          safeRun(`DELETE FROM tutor_tasks WHERE tutor_id IN (${ph}) OR student_id IN (${ph})`, [...ids, ...ids]);
          safeRun(`DELETE FROM student_certifications WHERE student_id IN (${ph}) OR tutor_id IN (${ph})`, [...ids, ...ids]);
          safeRun(`DELETE FROM student_achievements WHERE student_id IN (${ph}) OR tutor_id IN (${ph})`, [...ids, ...ids]);
          safeRun(`DELETE FROM cancellation_records WHERE cancelled_by IN (${ph})`, ids);
          safeRun(`DELETE FROM wallet_transactions WHERE student_id IN (${ph}) OR tutor_id IN (${ph})`, [...ids, ...ids]);
          safeRun(`DELETE FROM admin_conversation_states WHERE peer_user_id IN (${ph})`, ids);
          _db.prepare(`DELETE FROM users WHERE id IN (${ph})`).run(...ids);
        })();
      } finally {
        _db.pragma('foreign_keys = ON');
      }
    }

    _db.prepare('INSERT OR IGNORE INTO system_migrations (key) VALUES (?)').run(migrationKey);
  } catch (err) {
    console.warn('[Aviora DB] pruneAccountsExceptKrystelAndStephanie notice:', err.message);
  }
}

function fixStephanieManaloUsdRate() {
  try {
    const migKey = 'fix_stephanie_manalo_usd_rate_v1';
    const done = _db.prepare('SELECT key FROM system_migrations WHERE key = ?').get(migKey);
    if (done) return;

    const stephanieUsers = _db.prepare(`
      SELECT id FROM users
      WHERE LOWER(TRIM(email)) = 'snmanalo26@gmail.com'
         OR (role IN ('tutor', 'teacher') AND LOWER(TRIM(name)) LIKE '%stephanie manalo%')
    `).all();

    for (const u of stephanieUsers) {
      const tp = _db.prepare('SELECT id, subjects, subject_rates, hourly_rate FROM tutor_profiles WHERE user_id = ?').get(u.id);
      const ta = _db.prepare('SELECT id, subjects, subject_rates, hourly_rate FROM teacher_applications WHERE user_id = ?').get(u.id);
      const targetRate = 4;
      const subjRaw = tp?.subjects || ta?.subjects || '[]';
      let subjArr = [];
      try { subjArr = JSON.parse(subjRaw); } catch (e) { subjArr = []; }
      const rateMap = {};
      if (Array.isArray(subjArr)) {
        for (const s of subjArr) {
          if (s && String(s).trim()) rateMap[String(s).trim()] = targetRate;
        }
      }
      const rateMapJson = JSON.stringify(rateMap);

      if (tp) {
        _db.prepare(`
          UPDATE tutor_profiles
          SET hourly_rate = ?, rate_currency = 'USD',
              subject_rates = CASE WHEN ? != '{}' THEN ? ELSE subject_rates END,
              updated_at = CURRENT_TIMESTAMP
          WHERE user_id = ?
        `).run(targetRate, rateMapJson, rateMapJson, u.id);
      }
      if (ta) {
        _db.prepare(`
          UPDATE teacher_applications
          SET hourly_rate = ?, rate_currency = 'USD',
              subject_rates = CASE WHEN ? != '{}' THEN ? ELSE subject_rates END,
              updated_at = CURRENT_TIMESTAMP
          WHERE user_id = ?
        `).run(targetRate, rateMapJson, rateMapJson, u.id);
      }
    }

    _db.prepare('INSERT OR IGNORE INTO system_migrations (key) VALUES (?)').run(migKey);
  } catch (err) {
    console.warn('[Aviora DB] fixStephanieManaloUsdRate notice:', err.message);
  }
}

pruneAccountsExceptKrystelAndStephanie();
fixStephanieManaloUsdRate();

function ensureBuddyDemoAccounts() {
  try {
    const demoAccounts = [
      { name: 'Buddy Demo One', email: 'buddy.demo1@aviora.edu', grade: 'Grade 11 - High School' },
      { name: 'Buddy Demo Two', email: 'buddy.demo2@aviora.edu', grade: 'Grade 12 - High School' }
    ];
    const hash = bcrypt.hashSync('BuddyDemo123!', 10);
    for (const acc of demoAccounts) {
      let existing = _db.prepare('SELECT id FROM users WHERE LOWER(email) = ?').get(acc.email);
      if (!existing) {
        const ins = _db.prepare(`
          INSERT INTO users (name, email, password_hash, role, status, country)
          VALUES (?, ?, ?, 'student', 'active', 'United States')
        `).run(acc.name, acc.email, hash);
        existing = { id: ins.lastInsertRowid };
      }
      const sp = _db.prepare('SELECT id FROM student_profiles WHERE user_id = ?').get(existing.id);
      if (!sp) {
        _db.prepare(`
          INSERT INTO student_profiles (user_id, grade_level, school)
          VALUES (?, ?, 'Aviora Demo Academy')
        `).run(existing.id, acc.grade);
      }
    }
  } catch (err) {
    console.warn('[Aviora DB] ensureBuddyDemoAccounts notice:', err.message);
  }
}

function ensureJoshuaStephanieTrialLesson() {
  try {
    _db.exec(`
      CREATE TABLE IF NOT EXISTS system_migrations (
        key TEXT PRIMARY KEY,
        applied_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
    `);
    const migKey = 'joshua_stephanie_trial_lesson_v1';
    const already = _db.prepare('SELECT key FROM system_migrations WHERE key = ?').get(migKey);
    if (already) return;

    const joshua = _db.prepare(`
      SELECT id, name, email FROM users
      WHERE role = 'student'
        AND (LOWER(email) = 'joshuajayverildimabayao@gmail.com'
             OR (LOWER(name) LIKE '%joshua%' AND LOWER(name) LIKE '%dimabayao%'))
      ORDER BY id ASC LIMIT 1
    `).get();

    const stephanie = _db.prepare(`
      SELECT u.id, u.name, u.email, COALESCE(tp.hourly_rate, 4.0) AS rate
      FROM users u
      LEFT JOIN tutor_profiles tp ON tp.user_id = u.id
      WHERE u.role IN ('teacher', 'tutor')
        AND (LOWER(u.email) = 'snmanalo26@gmail.com'
             OR LOWER(u.name) LIKE '%stephanie manalo%')
      ORDER BY u.id ASC LIMIT 1
    `).get();

    if (!joshua || !stephanie) return;

    const todayManila = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Manila',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(new Date());

    const rateVal = Number(stephanie.rate) || 4.0;

    _db.transaction(() => {
      // Ensure Joshua's account is eligible to use this new trial lesson
      try {
        _db.prepare('UPDATE users SET trial_used = 0 WHERE id = ?').run(joshua.id);
      } catch (e) { }

      // 1. Create a new active, unused Trial Lesson subscription starting today
      const subIns = _db.prepare(`
        INSERT INTO student_subscriptions (
          user_id, plan_name, plan_key, lessons_total, lessons_remaining, price_paid,
          original_price, duration_days, purchase_date, approved_at, expires_at, status, is_trial
        ) VALUES (
          ?, 'Trial Lesson (50-Min)', 'trial', 1, 1, ?,
          ?, 60, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, datetime('now', '+60 days'), 'active', 1
        )
      `).run(joshua.id, rateVal, rateVal);
      const subId = subIns.lastInsertRowid;

      // 2. Create a new Pending / Unused Trial Lesson booking with Stephanie Manalo
      _db.prepare(`
        INSERT INTO tutoring_requests (
          student_id, tutor_id, subject, grade_level, requested_date, requested_time,
          duration_hours, hourly_rate, total_amount, status, payment_method,
          student_timezone, subscription_id, notes
        ) VALUES (
          ?, ?, 'English Language', 'High School', ?, '23:00 - 23:50',
          1.0, ?, ?, 'pending', 'trial',
          'Asia/Manila', ?, 'New Trial Lesson with Stephanie Manalo (Pending / Unused)'
        )
      `).run(joshua.id, stephanie.id, todayManila, rateVal, rateVal, subId);

      // 3. Notify both Joshua and Stephanie
      _db.prepare(`
        INSERT INTO notifications (user_id, title, message, type, is_read, in_app_visible, link)
        VALUES (?, ?, ?, 'booking', 0, 1, '/#student-lessons')
      `).run(
        joshua.id,
        'New Trial Lesson Available with Stephanie Manalo',
        `A new Trial Lesson with Stephanie Manalo has been booked under your account starting today (${todayManila}) and is set to Pending / Unused until conducted.`
      );

      _db.prepare(`
        INSERT INTO notifications (user_id, title, message, type, is_read, in_app_visible, link)
        VALUES (?, ?, ?, 'booking', 0, 1, '/#teacher-classes')
      `).run(
        stephanie.id,
        'New Trial Lesson Booking Assigned',
        `A new Trial Lesson booking from ${joshua.name} has been assigned to you starting today (${todayManila}, Status: Pending / Unused).`
      );

      _db.prepare('INSERT OR IGNORE INTO system_migrations (key) VALUES (?)').run(migKey);
    })();
  } catch (err) {
    console.warn('[Aviora DB] ensureJoshuaStephanieTrialLesson notice:', err.message);
  }
}

function cleanupKrystelAndBuddyDemoAccounts() {
  try {
    const migKey = 'cleanup_krystel_and_buddy_demo_v1';
    const done = _db.prepare('SELECT key FROM system_migrations WHERE key = ?').get(migKey);
    if (done) return;

    const targets = _db.prepare(`
      SELECT id, name, email FROM users
      WHERE LOWER(COALESCE(email, '')) IN (
        'buddy.demo1@aviora.edu',
        'buddy.demo2@aviora.edu',
        'comiakrystel65@gmail.com'
      )
    `).all();

    if (targets.length === 0) {
      _db.prepare('INSERT OR IGNORE INTO system_migrations (key) VALUES (?)').run(migKey);
      return;
    }

    const ids = targets.map(u => Number(u.id)).filter(Boolean);
    const ph = ids.map(() => '?').join(', ');

    _db.pragma('foreign_keys = OFF');
    try {
      _db.transaction(() => {
        const safeRun = (sql, params) => {
          try { _db.prepare(sql).run(...params); } catch (e) { }
        };
        safeRun(`DELETE FROM payment_audit_logs WHERE actor_id IN (${ph}) OR invoice_id IN (SELECT id FROM invoices WHERE student_id IN (${ph})) OR payment_id IN (SELECT id FROM paypal_payments WHERE student_id IN (${ph}))`, [...ids, ...ids, ...ids]);
        safeRun(`DELETE FROM paypal_payments WHERE student_id IN (${ph})`, ids);
        safeRun(`DELETE FROM voucher_redemptions WHERE student_id IN (${ph})`, ids);
        safeRun(`UPDATE vouchers SET assigned_student_id = NULL WHERE assigned_student_id IN (${ph})`, ids);
        safeRun(`DELETE FROM invoices WHERE student_id IN (${ph})`, ids);
        safeRun(`DELETE FROM wallet_transactions WHERE student_id IN (${ph})`, ids);
        safeRun(`DELETE FROM student_wallets WHERE student_id IN (${ph})`, ids);
        safeRun(`DELETE FROM subscription_schedule_slots WHERE student_id IN (${ph})`, ids);
        safeRun(`DELETE FROM student_subscriptions WHERE user_id IN (${ph})`, ids);
        safeRun(`DELETE FROM tutoring_requests WHERE student_id IN (${ph})`, ids);
        safeRun(`DELETE FROM buddy_messages WHERE sender_id IN (${ph}) OR session_id IN (SELECT id FROM buddy_sessions WHERE student1_id IN (${ph}) OR student2_id IN (${ph}))`, [...ids, ...ids, ...ids]);
        safeRun(`DELETE FROM buddy_ratings WHERE reviewer_id IN (${ph}) OR reviewed_user_id IN (${ph})`, [...ids, ...ids]);
        safeRun(`DELETE FROM buddy_sessions WHERE student1_id IN (${ph}) OR student2_id IN (${ph})`, [...ids, ...ids]);
        safeRun(`DELETE FROM student_certifications WHERE student_id IN (${ph})`, ids);
        safeRun(`DELETE FROM student_achievements WHERE student_id IN (${ph})`, ids);
        safeRun(`DELETE FROM student_occupied_slots WHERE student_id IN (${ph})`, ids);
        safeRun(`DELETE FROM student_profiles WHERE user_id IN (${ph})`, ids);
        safeRun(`DELETE FROM reviews WHERE student_id IN (${ph})`, ids);
        safeRun(`DELETE FROM messages WHERE sender_id IN (${ph}) OR receiver_id IN (${ph})`, [...ids, ...ids]);
        safeRun(`DELETE FROM notifications WHERE user_id IN (${ph})`, ids);
        safeRun(`DELETE FROM email_notifications_log WHERE user_id IN (${ph})`, ids);
        safeRun(`DELETE FROM user_preferences WHERE user_id IN (${ph})`, ids);
        safeRun(`DELETE FROM user_avatars WHERE user_id IN (${ph})`, ids);
        safeRun(`DELETE FROM inquiries WHERE LOWER(COALESCE(email, '')) IN ('buddy.demo1@aviora.edu', 'buddy.demo2@aviora.edu', 'comiakrystel65@gmail.com')`, []);
        safeRun(`DELETE FROM users WHERE id IN (${ph})`, ids);
      })();
    } finally {
      _db.pragma('foreign_keys = ON');
      _db.prepare('INSERT OR IGNORE INTO system_migrations (key) VALUES (?)').run(migKey);
    }
  } catch (err) {
    console.warn('[Aviora DB] cleanupKrystelAndBuddyDemoAccounts notice:', err.message);
  }
}

cleanupKrystelAndBuddyDemoAccounts();

function ensureStephanieManaloVisible() {
  try {
    const migKey = 'ensure_stephanie_manalo_visible_v1';
    const done = _db.prepare('SELECT key FROM system_migrations WHERE key = ?').get(migKey);
    if (done) return;

    const stephanieUsers = _db.prepare(`
      SELECT id FROM users
      WHERE LOWER(TRIM(email)) = 'snmanalo26@gmail.com'
         OR (role IN ('tutor', 'teacher') AND LOWER(TRIM(name)) LIKE '%stephanie manalo%')
    `).all();

    for (const u of stephanieUsers) {
      _db.prepare(`
        UPDATE users
        SET status = 'active',
            updated_at = CURRENT_TIMESTAMP
        WHERE id = ? AND status != 'active'
      `).run(u.id);

      _db.prepare(`
        UPDATE teacher_applications
        SET status = 'approved',
            updated_at = CURRENT_TIMESTAMP
        WHERE user_id = ? AND status != 'approved'
      `).run(u.id);

      _db.prepare(`
        UPDATE tutor_profiles
        SET is_active = 1,
            updated_at = CURRENT_TIMESTAMP
        WHERE user_id = ? AND COALESCE(is_active, 0) != 1
      `).run(u.id);
    }

    _db.prepare('INSERT OR IGNORE INTO system_migrations (key) VALUES (?)').run(migKey);
  } catch (err) {
    console.warn('[Aviora DB] ensureStephanieManaloVisible notice:', err.message);
  }
}

function fixUnapprovedTutorApplicantRoles() {
  try {
    const migKey = 'fix_unapproved_tutor_applicant_roles_v1';
    const done = _db.prepare('SELECT key FROM system_migrations WHERE key = ?').get(migKey);
    if (done) return;

    const unapprovedTutors = _db.prepare(`
      SELECT u.id
      FROM users u
      LEFT JOIN teacher_applications ta ON ta.user_id = u.id
      WHERE u.role IN ('tutor', 'teacher')
        AND LOWER(TRIM(u.email)) != 'snmanalo26@gmail.com'
        AND (ta.id IS NULL OR LOWER(COALESCE(ta.status, 'pending')) != 'approved')
    `).all();

    for (const row of unapprovedTutors) {
      _db.prepare("UPDATE users SET role = 'tutor_applicant', updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(row.id);
      _db.prepare("UPDATE tutor_profiles SET is_active = 0, updated_at = CURRENT_TIMESTAMP WHERE user_id = ?").run(row.id);
    }

    _db.prepare('INSERT OR IGNORE INTO system_migrations (key) VALUES (?)').run(migKey);
  } catch (err) {
    console.warn('[Aviora DB] fixUnapprovedTutorApplicantRoles notice:', err.message);
  }
}

function fixBongManaloAndUnapprovedApplicants() {
  try {
    const migKey = 'fix_bong_manalo_and_unapproved_applicants_v2';
    const done = _db.prepare('SELECT key FROM system_migrations WHERE key = ?').get(migKey);
    if (done) return;

    const ensureAppForApplicant = (userRow, forcePending = false) => {
      if (!userRow) return;
      _db.prepare("UPDATE users SET role = 'tutor_applicant', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND role IN ('tutor', 'teacher', 'tutor_applicant')").run(userRow.id);
      _db.prepare("UPDATE tutor_profiles SET is_active = 0, updated_at = CURRENT_TIMESTAMP WHERE user_id = ?").run(userRow.id);

      const existingApp = _db.prepare('SELECT id, status FROM teacher_applications WHERE user_id = ?').get(userRow.id);
      const prof = _db.prepare('SELECT * FROM tutor_profiles WHERE user_id = ?').get(userRow.id);

      if (existingApp) {
        if (forcePending) {
          _db.prepare(`
            UPDATE teacher_applications
            SET status = 'pending', reviewed_by = NULL, reviewed_at = NULL, updated_at = CURRENT_TIMESTAMP
            WHERE id = ?
          `).run(existingApp.id);
        }
      } else {
        _db.prepare(`
          INSERT INTO teacher_applications (
            user_id, headline, bio, highest_degree, institution, years_experience,
            subjects, subject_rates, grade_levels, hourly_rate, rate_currency,
            country, timezone, availability_schedule, status
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')
        `).run(
          userRow.id,
          prof?.headline || 'Educator Specialist',
          prof?.bio || 'Prospective educator awaiting administrator review and verification.',
          prof?.highest_degree || '',
          prof?.institution || '',
          prof?.years_experience || 0,
          prof?.subjects || '[]',
          prof?.subject_rates || '{}',
          prof?.grade_levels || '[]',
          Number(prof?.hourly_rate) || 40,
          prof?.rate_currency || 'USD',
          prof?.country || userRow.country || 'United States',
          prof?.timezone || 'America/New_York',
          prof?.availability_schedule || '{}'
        );
      }
    };

    // 1. Explicitly ensure Bong Manalo is classified as Tutor Applicant with Pending Review status
    const bongUsers = _db.prepare(`
      SELECT id, country, role FROM users
      WHERE LOWER(TRIM(email)) = 'iambongmanalo@gmail.com'
         OR LOWER(TRIM(name)) = 'bong manalo'
    `).all();
    for (const bong of bongUsers) {
      ensureAppForApplicant(bong, true);
    }

    // 2. Ensure every tutor_applicant has a teacher_applications record and inactive tutor_profiles
    const applicants = _db.prepare("SELECT id, country, role FROM users WHERE role = 'tutor_applicant'").all();
    for (const appUser of applicants) {
      ensureAppForApplicant(appUser, false);
    }

    // 3. Demote any other unapproved tutor/teacher accounts back to tutor_applicant
    const unapprovedTutors = _db.prepare(`
      SELECT u.id, u.country, u.role
      FROM users u
      LEFT JOIN teacher_applications ta ON ta.user_id = u.id
      WHERE u.role IN ('tutor', 'teacher')
        AND LOWER(TRIM(u.email)) != 'snmanalo26@gmail.com'
        AND (ta.id IS NULL OR LOWER(COALESCE(ta.status, 'pending')) != 'approved')
    `).all();
    for (const row of unapprovedTutors) {
      ensureAppForApplicant(row, false);
    }

    _db.prepare('INSERT OR IGNORE INTO system_migrations (key) VALUES (?)').run(migKey);
  } catch (err) {
    console.warn('[Aviora DB] fixBongManaloAndUnapprovedApplicants notice:', err.message);
  }
}

function resolveConversationId(senderId, receiverId) {
  const s = Number(senderId) || 0;
  const r = Number(receiverId) || 0;
  if (!s && !r) return null;
  if (!s || !r) return `conv_user_${s || r}`;
  try {
    const sUser = _db.prepare('SELECT role FROM users WHERE id = ?').get(s);
    const rUser = _db.prepare('SELECT role FROM users WHERE id = ?').get(r);
    const sAdmin = sUser && (sUser.role === 'admin' || sUser.role === 'employee');
    const rAdmin = rUser && (rUser.role === 'admin' || rUser.role === 'employee');
    if (sAdmin && !rAdmin) return `conv_admin_${r}`;
    if (rAdmin && !sAdmin) return `conv_admin_${s}`;
  } catch (e) { }
  return `conv_${Math.min(s, r)}_${Math.max(s, r)}`;
}

function backfillMessageConversationIds() {
  try {
    const rows = _db.prepare("SELECT id, sender_id, receiver_id FROM messages WHERE conversation_id IS NULL OR conversation_id = ''").all();
    if (!rows || rows.length === 0) return;
    const upd = _db.prepare('UPDATE messages SET conversation_id = ? WHERE id = ?');
    for (const row of rows) {
      const cid = resolveConversationId(row.sender_id, row.receiver_id);
      if (cid) upd.run(cid, row.id);
    }
  } catch (err) {
    console.warn('[Aviora DB] backfillMessageConversationIds notice:', err.message);
  }
}

function dedupReconciledMessages() {
  try {
    const migKey = 'dedup_reconciled_messages_v1';
    const done = _db.prepare('SELECT key FROM system_migrations WHERE key = ?').get(migKey);
    if (done) return;
    _db.prepare(`
      DELETE FROM messages
      WHERE id NOT IN (
        SELECT MIN(id)
        FROM messages
        GROUP BY COALESCE(sender_id, 0), receiver_id, content, COALESCE(attachment_url, ''), created_at
      )
    `).run();
    _db.prepare('INSERT OR IGNORE INTO system_migrations (key) VALUES (?)').run(migKey);
  } catch (err) {
    console.warn('[Aviora DB] dedupReconciledMessages notice:', err.message);
  }
}

function restoreMissingCoreAccounts() {
  let restoredCount = 0;
  try {
    const defaultPassHash = bcrypt.hashSync('Aviora2026!', 10);
    const coreUsers = [
      {
        id: 51,
        name: 'Stephanie Manalo',
        email: 'snmanalo26@gmail.com',
        role: 'tutor',
        phone: null,
        avatar_url: 'https://images.unsplash.com/photo-1573496359142-b8d87734a5a2?auto=format&fit=crop&w=300&q=80',
        country: 'Philippines',
        timezone: 'Asia/Manila',
        created_at: '2026-12-11 08:00:00'
      },
      {
        id: 53,
        name: 'Joshua Jay Veril Dimabayao',
        email: 'joshuajayverildimabayao@gmail.com',
        role: 'student',
        phone: null,
        avatar_url: 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?auto=format&fit=crop&w=300&q=80',
        country: 'United States',
        timezone: 'America/New_York',
        created_at: '2026-12-12 08:00:00'
      },
      {
        id: 54,
        name: 'Vitor',
        email: 'vitorhugoc.correia@live.com',
        role: 'student',
        phone: null,
        avatar_url: 'https://images.unsplash.com/photo-1500648767791-00dcc994a43e?auto=format&fit=crop&w=300&q=80',
        country: 'Brazil',
        timezone: 'America/Sao_Paulo',
        created_at: '2026-12-13 08:00:00'
      },
      {
        id: 59,
        name: 'Julia Barretto',
        email: 'juliabarretto@gmail.com',
        role: 'student',
        phone: '09929881133',
        avatar_url: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=300&q=80',
        country: 'Philippines',
        timezone: 'Asia/Manila',
        created_at: '2026-12-17 08:00:00'
      },
      {
        id: 60,
        name: 'Bong Manalo',
        email: 'iambongmanalo@gmail.com',
        role: 'tutor_applicant',
        phone: null,
        avatar_url: 'https://images.unsplash.com/photo-1506794778202-cad84cf45f1d?auto=format&fit=crop&w=300&q=80',
        country: 'United States',
        timezone: 'America/New_York',
        created_at: '2026-12-17 09:00:00'
      }
    ];

    for (const u of coreUsers) {
      let existing = _db.prepare('SELECT id, role FROM users WHERE LOWER(TRIM(email)) = LOWER(?)').get(u.email);
      if (!existing) {
        const idOccupied = _db.prepare('SELECT id FROM users WHERE id = ?').get(u.id);
        if (!idOccupied) {
          _db.prepare('INSERT INTO users (id, name, email, canonical_email, password_hash, role, phone, avatar_url, country, timezone, auth_provider, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
            .run(u.id, u.name, u.email, normalizeCanonicalEmail(u.email), defaultPassHash, u.role, u.phone, u.avatar_url, u.country, u.timezone, 'restored_pending_reset', 'active', u.created_at);
        } else {
          _db.prepare('INSERT INTO users (name, email, canonical_email, password_hash, role, phone, avatar_url, country, timezone, auth_provider, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
            .run(u.name, u.email, normalizeCanonicalEmail(u.email), defaultPassHash, u.role, u.phone, u.avatar_url, u.country, u.timezone, 'restored_pending_reset', 'active', u.created_at);
        }
        existing = _db.prepare('SELECT id, role FROM users WHERE LOWER(TRIM(email)) = LOWER(?)').get(u.email);
        if (existing) {
          restoredCount++;
          try {
            saveUserPreferences(existing.id, {
              theme: 'light',
              country: u.country,
              timezone: u.timezone,
              language: 'en-US',
              linked_gmail: u.email,
              notif_website: 1,
              notif_gmail: 1,
              notif_security_emails: 1
            });
          } catch (e) { }
        }
      }
      if (!existing) continue;

      if (u.role === 'student') {
        const sp = _db.prepare('SELECT id FROM student_profiles WHERE user_id = ?').get(existing.id);
        if (!sp) {
          const grade = u.email === 'juliabarretto@gmail.com' ? 'College / Undergraduate' : 'Grade 11 - High School';
          const school = u.email === 'juliabarretto@gmail.com' ? 'Batangas Eastern Colleges' : 'High School';
          _db.prepare(`
            INSERT INTO student_profiles (user_id, grade_level, school, learning_goals)
            VALUES (?, ?, ?, 'Achieve academic excellence and master core coursework.')
          `).run(existing.id, grade, school);
        }
      } else if (u.email === 'snmanalo26@gmail.com') {
        const subjects = ['English Language', 'Conversational English', 'English Grammar', 'Vocabulary Development', 'Reading Comprehension', 'Speaking & Listening Skills', 'Business English'];
        const subjectRates = {
          'English Language': 4,
          'Conversational English': 4,
          'English Grammar': 4,
          'Vocabulary Development': 6,
          'Reading Comprehension': 4,
          'Speaking & Listening Skills': 4,
          'Business English': 4
        };
        const sched = JSON.stringify({
          monday: { available: true, start: '19:00', end: '22:00' },
          tuesday: { available: true, start: '18:00', end: '22:00' },
          wednesday: { available: true, start: '17:00', end: '23:00' },
          thursday: { available: true, start: '18:00', end: '22:00' },
          friday: { available: true, start: '18:00', end: '22:00' },
          saturday: { available: true, start: '17:00', end: '22:00' },
          sunday: { available: false }
        });
        const ta = _db.prepare('SELECT id FROM teacher_applications WHERE user_id = ?').get(existing.id);
        if (!ta) {
          _db.prepare(`
            INSERT INTO teacher_applications (
              user_id, headline, highest_degree, institution, years_experience,
              subjects, subject_rates, grade_levels, hourly_rate, rate_currency,
              country, timezone, bio, availability_schedule, status
            ) VALUES (?, 'Bachelors Degree', 'Bachelors Degree', 'National Teachers College', 4, ?, ?, ?, 4, 'USD', 'Philippines', 'Asia/Manila', 'Verified English educator specializing in academic and conversational English.', ?, 'approved')
          `).run(existing.id, JSON.stringify(subjects), JSON.stringify(subjectRates), JSON.stringify(['Elementary', 'Middle School', 'High School', 'College']), sched);
        }
        const tp = _db.prepare('SELECT id FROM tutor_profiles WHERE user_id = ?').get(existing.id);
        if (!tp) {
          const taRow = _db.prepare('SELECT id FROM teacher_applications WHERE user_id = ?').get(existing.id);
          _db.prepare(`
            INSERT INTO tutor_profiles (
              user_id, application_id, headline, bio, highest_degree, institution, years_experience,
              subjects, subject_rates, grade_levels, hourly_rate, rate_currency,
              country, timezone, rating, reviews_count, total_sessions, availability_schedule, is_featured, is_active
            ) VALUES (?, ?, 'Bachelors Degree', 'Verified English educator specializing in academic and conversational English.', 'Bachelors Degree', 'National Teachers College', 4, ?, ?, ?, 4, 'USD', 'Philippines', 'Asia/Manila', 5.0, 0, 0, ?, 1, 1)
          `).run(existing.id, taRow?.id || null, JSON.stringify(subjects), JSON.stringify(subjectRates), JSON.stringify(['Elementary', 'Middle School', 'High School', 'College']), sched);
        }
      } else if (u.email === 'iambongmanalo@gmail.com') {
        const ta = _db.prepare('SELECT id FROM teacher_applications WHERE user_id = ?').get(existing.id);
        if (!ta) {
          _db.prepare(`
            INSERT INTO teacher_applications (
              user_id, headline, bio, country, timezone, status
            ) VALUES (?, 'Educator Specialist', 'Prospective educator awaiting administrator review and verification.', 'United States', 'America/New_York', 'pending')
          `).run(existing.id);
        }
      }
    }
    return restoredCount;
  } catch (err) {
    console.warn('[Aviora DB] restoreMissingCoreAccounts notice:', err.message);
    return restoredCount;
  }
}

function runAdditiveSchemaAndPreserveSeeds() {
  initSchema();
  ensureAdminAccount();
  restoreMissingCoreAccounts();
  ensureInquirySeedData();
  ensureTutorLocations();
  ensurePaymentSettings();
  ensureAdminModulesSeedData();
  ensureStephanieManaloApproved();
  ensureStephanieManaloVisible();
  fixUnapprovedTutorApplicantRoles();
  fixBongManaloAndUnapprovedApplicants();
  backfillMessageConversationIds();
  dedupReconciledMessages();
  pruneAccountsExceptKrystelAndStephanie();
  cleanupKrystelAndBuddyDemoAccounts();
  ensureJoshuaStephanieTrialLesson();
  fixStephanieManaloUsdRate();
  try {
    _db.pragma('wal_checkpoint(TRUNCATE)');
  } catch (e) { }
}

async function ensureRemoteDbHydrated(options = {}) {
  const { forceCheck = false, maxAgeMs = 1500 } = options || {};
  if (!isRemoteDbSyncConfigured()) {
    _remoteHydrateCompleted = true;
    return false;
  }
  if (_remoteFlushInFlight) {
    try { await _remoteFlushInFlight; } catch (e) { }
  }
  if (_remoteHydratePromise) return _remoteHydratePromise;

  const now = Date.now();
  if (_remoteHydrateCompleted && !forceCheck && (now - _lastHydrateCheckAt) < maxAgeMs) {
    return false;
  }

  _remoteHydratePromise = (async () => {
    try {
      const provider = getRemoteSyncProvider();
      if (_remoteHydrateCompleted && provider && (provider.type === 'upstash' || provider.type === 'postgres' || provider.type === 'blob') && _localSyncedRevision) {
        const remoteRev = await fetchRemoteSnapshotRevision(provider).catch(() => null);
        if (remoteRev && remoteRev === _localSyncedRevision) {
          if (provider.type === 'postgres' && forceCheck) {
            await reconcilePgUsersIntoSqlite(provider).catch(() => { });
            await reconcilePgMessagesIntoSqlite(provider).catch(() => { });
          }
          _remoteHydrateSucceeded = true;
          _lastHydrateCheckAt = Date.now();
          return false;
        }
      }

      const fetched = await fetchRemoteSnapshotBuffer(provider);
      _lastHydrateCheckAt = Date.now();
      _remoteHydrateSucceeded = true;
      const buf = fetched && fetched.buffer ? fetched.buffer : null;
      if (buf && buf.length >= 4096 && buf.subarray(0, 15).toString('utf8') === 'SQLite format 3') {
        const incomingDigest = computeBufferSha256(buf);
        if (_remoteHydrateCompleted && _localSnapshotDigest && incomingDigest === _localSnapshotDigest) {
          if (fetched.revision) _localSyncedRevision = fetched.revision;
          return false;
        }

        const incomingPath = `${dbPath}.incoming.${process.pid}`;
        fs.writeFileSync(incomingPath, buf);
        try { _db.pragma('wal_checkpoint(TRUNCATE)'); } catch (e) { }
        try { _db.close(); } catch (e) { }
        for (const sidecar of [`${dbPath}-wal`, `${dbPath}-shm`]) {
          try { if (fs.existsSync(sidecar)) fs.unlinkSync(sidecar); } catch (e) { }
        }
        try {
          fs.renameSync(incomingPath, dbPath);
        } catch (renErr) {
          fs.copyFileSync(incomingPath, dbPath);
          try { fs.unlinkSync(incomingPath); } catch (e) { }
        }
        _db = openSqliteHandle(dbPath);
        // Upgrade schema additively ONLY without overwriting existing user state
        await reconcilePgUsersIntoSqlite(provider).catch(() => { });
        runAdditiveSchemaAndPreserveSeeds();
        await reconcilePgAvatarsIntoSqlite(provider).catch(() => { });
        await reconcilePgMessagesIntoSqlite(provider).catch(() => { });
        _localSnapshotDigest = incomingDigest;
        _localSyncedRevision = fetched.revision || incomingDigest;
        return true;
      }
      if (provider && provider.type === 'postgres' && (!_remoteHydrateCompleted || forceCheck)) {
        await reconcilePgUsersIntoSqlite(provider).catch(() => { });
        restoreMissingCoreAccounts();
        await reconcilePgAvatarsIntoSqlite(provider).catch(() => { });
        await reconcilePgMessagesIntoSqlite(provider).catch(() => { });
      } else if (!_remoteHydrateCompleted) {
        restoreMissingCoreAccounts();
      }
      return false;
    } catch (err) {
      console.warn('Remote DB snapshot hydration notice:', err.message);
      return false;
    } finally {
      _remoteHydrateCompleted = true;
      _remoteHydratePromise = null;
    }
  })();

  return _remoteHydratePromise;
}

async function reconcilePgAvatarsIntoSqlite(provider) {
  if (!provider || provider.type !== 'postgres') return;
  try {
    const pool = await ensurePgRemoteSchema(provider.connectionString);
    const r = await pool.query('SELECT user_id, mime_type, image_data, file_size, version_tag, blob_url FROM aviora_user_avatars');
    const rows = Array.isArray(r.rows) ? r.rows : [];
    for (const row of rows) {
      const uid = Number(row.user_id);
      if (!uid || !row.image_data) continue;
      const localAv = _db.prepare('SELECT version_tag, image_data FROM user_avatars WHERE user_id = ?').get(uid);
      const remoteVer = Number(row.version_tag || 0);
      const localVer = Number(localAv?.version_tag || 0);
      if (!localAv || !localAv.image_data || remoteVer > localVer || (remoteVer === localVer && !localAv.image_data)) {
        const cleanBlobUrl = row.blob_url && String(row.blob_url).trim() && !String(row.blob_url).includes('.blob.vercel-storage.com')
          ? String(row.blob_url).trim()
          : null;
        const canonicalUrl = cleanBlobUrl || `/api/auth/avatar/${uid}?v=${row.version_tag || Date.now()}`;
        _db.prepare(`
          INSERT INTO user_avatars (user_id, mime_type, image_data, file_size, version_tag, blob_url, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
          ON CONFLICT(user_id) DO UPDATE SET
            mime_type = excluded.mime_type,
            image_data = excluded.image_data,
            file_size = excluded.file_size,
            version_tag = excluded.version_tag,
            blob_url = excluded.blob_url,
            updated_at = CURRENT_TIMESTAMP
        `).run(uid, row.mime_type || 'image/jpeg', row.image_data, Number(row.file_size || 0), String(row.version_tag || Date.now()), cleanBlobUrl);
        _db.prepare('UPDATE users SET avatar_url = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(canonicalUrl, uid);
        try { _db.prepare('UPDATE tutor_profiles SET avatar_url = ?, updated_at = CURRENT_TIMESTAMP WHERE user_id = ?').run(canonicalUrl, uid); } catch (e) { }
      }
    }
  } catch (err) {
    console.warn('[Aviora DB] reconcilePgAvatarsIntoSqlite notice:', err.message);
  }
}

function buildRemoteMessageKey(row) {
  const hash = crypto.createHash('sha1').update(String(row?.content || '')).digest('hex').slice(0, 12);
  return `${Number(row?.sender_id || 0)}:${Number(row?.receiver_id || 0)}:${String(row?.created_at || '')}:${hash}`;
}

async function syncRemoteMessageRecord(msgRow) {
  try {
    if (!msgRow || !msgRow.receiver_id) return;
    const provider = getRemoteSyncProvider();
    if (!provider || provider.type !== 'postgres') return;
    const pool = await ensurePgRemoteSchema(provider.connectionString);
    if (!pool) return;
    const msgKey = buildRemoteMessageKey(msgRow);
    const convId = msgRow.conversation_id || resolveConversationId(msgRow.sender_id, msgRow.receiver_id);
    await pool.query(`
      INSERT INTO aviora_messages (
        msg_key, sqlite_id, conversation_id, sender_id, receiver_id, sender_name, sender_email,
        subject, content, status, delivered_at, read_at, is_read,
        attachment_url, attachment_name, attachment_type, attachment_size, created_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)
      ON CONFLICT (msg_key) DO UPDATE SET
        status = CASE WHEN EXCLUDED.is_read = 1 OR aviora_messages.is_read = 1 THEN 'seen' ELSE EXCLUDED.status END,
        is_read = GREATEST(aviora_messages.is_read, EXCLUDED.is_read),
        read_at = COALESCE(aviora_messages.read_at, EXCLUDED.read_at)
    `, [
      msgKey,
      msgRow.id ? Number(msgRow.id) : null,
      convId || null,
      msgRow.sender_id ? Number(msgRow.sender_id) : null,
      Number(msgRow.receiver_id),
      msgRow.sender_name || null,
      msgRow.sender_email || null,
      msgRow.subject || null,
      String(msgRow.content || ''),
      msgRow.status || 'sent',
      msgRow.delivered_at ? String(msgRow.delivered_at) : null,
      msgRow.read_at ? String(msgRow.read_at) : null,
      Number(msgRow.is_read || 0),
      msgRow.attachment_url || null,
      msgRow.attachment_name || null,
      msgRow.attachment_type || null,
      msgRow.attachment_size ? String(msgRow.attachment_size) : null,
      String(msgRow.created_at || new Date().toISOString())
    ]);
  } catch (err) {
    console.warn('[Aviora DB] syncRemoteMessageRecord notice:', err.message);
  }
}

async function reconcilePgMessagesIntoSqlite(provider) {
  if (!provider || provider.type !== 'postgres') return;
  try {
    const pool = await ensurePgRemoteSchema(provider.connectionString);
    if (!pool) return;
    const r = await pool.query('SELECT * FROM aviora_messages ORDER BY created_at ASC');
    const remoteRows = Array.isArray(r.rows) ? r.rows : [];
    const findLocalStmt = _db.prepare(`
      SELECT id, is_read, status FROM messages
      WHERE COALESCE(sender_id, 0) = COALESCE(?, 0)
        AND receiver_id = ?
        AND content = ?
        AND created_at = ?
      LIMIT 1
    `);
    const insLocalStmt = _db.prepare(`
      INSERT INTO messages (
        conversation_id, sender_id, receiver_id, sender_name, sender_email, subject, content,
        status, delivered_at, read_at, is_read, attachment_url, attachment_name, attachment_type, attachment_size, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const row of remoteRows) {
      const senderNum = row.sender_id ? Number(row.sender_id) : 0;
      const receiverNum = Number(row.receiver_id);
      let local = null;
      if (row.sqlite_id) {
        local = _db.prepare('SELECT id, is_read, status FROM messages WHERE id = ? AND receiver_id = ? AND content = ? LIMIT 1')
          .get(Number(row.sqlite_id), receiverNum, row.content);
      }
      if (!local) {
        local = findLocalStmt.get(senderNum, receiverNum, row.content, row.created_at);
      }
      if (!local) {
        const recvExists = _db.prepare('SELECT id FROM users WHERE id = ?').get(Number(row.receiver_id));
        if (!recvExists) continue;
        const desiredId = row.sqlite_id ? Number(row.sqlite_id) : null;
        const idOccupied = desiredId ? _db.prepare('SELECT id FROM messages WHERE id = ?').get(desiredId) : true;
        if (desiredId && !idOccupied) {
          _db.prepare(`
            INSERT INTO messages (
              id, conversation_id, sender_id, receiver_id, sender_name, sender_email, subject, content,
              status, delivered_at, read_at, is_read, attachment_url, attachment_name, attachment_type, attachment_size, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `).run(
            desiredId,
            row.conversation_id || resolveConversationId(row.sender_id, row.receiver_id),
            row.sender_id ? Number(row.sender_id) : null,
            Number(row.receiver_id),
            row.sender_name || null,
            row.sender_email || null,
            row.subject || null,
            row.content,
            row.status || 'sent',
            row.delivered_at || null,
            row.read_at || null,
            Number(row.is_read || 0),
            row.attachment_url || null,
            row.attachment_name || null,
            row.attachment_type || null,
            row.attachment_size || null,
            row.created_at
          );
        } else {
          insLocalStmt.run(
            row.conversation_id || resolveConversationId(row.sender_id, row.receiver_id),
            row.sender_id ? Number(row.sender_id) : null,
            Number(row.receiver_id),
            row.sender_name || null,
            row.sender_email || null,
            row.subject || null,
            row.content,
            row.status || 'sent',
            row.delivered_at || null,
            row.read_at || null,
            Number(row.is_read || 0),
            row.attachment_url || null,
            row.attachment_name || null,
            row.attachment_type || null,
            row.attachment_size || null,
            row.created_at
          );
        }
      } else if (Number(row.is_read) === 1 && Number(local.is_read) === 0) {
        _db.prepare("UPDATE messages SET is_read = 1, status = 'seen', read_at = COALESCE(read_at, ?) WHERE id = ?").run(row.read_at || row.created_at, local.id);
      }
    }
  } catch (err) {
    console.warn('[Aviora DB] reconcilePgMessagesIntoSqlite notice:', err.message);
  }
}

async function syncRemoteUserRecord(userRow) {
  try {
    if (!userRow || !userRow.email) return;
    const provider = getRemoteSyncProvider();
    if (!provider || provider.type !== 'postgres') return;
    const pool = await ensurePgRemoteSchema(provider.connectionString);
    if (!pool) return;
    const emailKey = String(userRow.email).trim().toLowerCase();
    await pool.query(`
      INSERT INTO aviora_users (
        email_key, sqlite_id, name, email, password_hash, role, phone, avatar_url, country, timezone, status, created_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
      ON CONFLICT (email_key) DO UPDATE SET
        name = EXCLUDED.name,
        password_hash = COALESCE(EXCLUDED.password_hash, aviora_users.password_hash),

        role = EXCLUDED.role,
        phone = COALESCE(EXCLUDED.phone, aviora_users.phone),
        avatar_url = COALESCE(EXCLUDED.avatar_url, aviora_users.avatar_url),
        country = COALESCE(EXCLUDED.country, aviora_users.country),
        timezone = COALESCE(EXCLUDED.timezone, aviora_users.timezone),
        status = COALESCE(EXCLUDED.status, aviora_users.status)
    `, [
      emailKey,
      userRow.id ? Number(userRow.id) : null,
      userRow.name || 'User',
      userRow.email,
      userRow.password_hash || null,
      userRow.role || 'student',
      userRow.phone || null,
      userRow.avatar_url || null,
      userRow.country || null,
      userRow.timezone || null,
      userRow.status || 'active',
      userRow.created_at ? String(userRow.created_at) : null
    ]);
  } catch (err) {
    console.warn('[Aviora DB] syncRemoteUserRecord notice:', err.message);
  }
}

async function reconcilePgUsersIntoSqlite(provider) {
  if (!provider || provider.type !== 'postgres') return;
  try {
    const pool = await ensurePgRemoteSchema(provider.connectionString);
    if (!pool) return;
    const r = await pool.query('SELECT * FROM aviora_users ORDER BY COALESCE(sqlite_id, 999999) ASC');
    const rows = Array.isArray(r.rows) ? r.rows : [];
    for (const row of rows) {
      const existing = _db.prepare('SELECT id, auth_provider FROM users WHERE LOWER(TRIM(email)) = LOWER(?)').get(row.email);
      if (existing && existing.auth_provider === 'restored_pending_reset' && row.password_hash) {
        _db.prepare("UPDATE users SET password_hash = ?, auth_provider = 'local', canonical_email = COALESCE(canonical_email, ?) WHERE id = ?")
          .run(row.password_hash, normalizeCanonicalEmail(row.email), existing.id);
      }
      if (!existing) {
        const desiredId = row.sqlite_id ? Number(row.sqlite_id) : null;
        const idOccupied = desiredId ? _db.prepare('SELECT id FROM users WHERE id = ?').get(desiredId) : true;
        if (desiredId && !idOccupied) {
          _db.prepare('INSERT INTO users (id, name, email, canonical_email, password_hash, role, phone, avatar_url, country, timezone, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, CURRENT_TIMESTAMP))')
            .run(desiredId, row.name, row.email, normalizeCanonicalEmail(row.email), row.password_hash, row.role, row.phone, row.avatar_url, row.country, row.timezone, row.status || 'active', row.created_at);
        } else {
          _db.prepare('INSERT INTO users (name, email, canonical_email, password_hash, role, phone, avatar_url, country, timezone, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, CURRENT_TIMESTAMP))')
            .run(row.name, row.email, normalizeCanonicalEmail(row.email), row.password_hash, row.role, row.phone, row.avatar_url, row.country, row.timezone, row.status || 'active', row.created_at);
        }
        const insertedUser = _db.prepare('SELECT id, role FROM users WHERE LOWER(TRIM(email)) = LOWER(?)').get(row.email);
        if (insertedUser && insertedUser.role === 'student') {
          const sp = _db.prepare('SELECT id FROM student_profiles WHERE user_id = ?').get(insertedUser.id);
          if (!sp) {
            _db.prepare("INSERT INTO student_profiles (user_id, grade_level, school) VALUES (?, 'Grade 11 - High School', '')").run(insertedUser.id);
          }
        }
      }
    }
  } catch (err) {
    console.warn('[Aviora DB] reconcilePgUsersIntoSqlite notice:', err.message);
  }
}

async function flushRemoteDbSnapshot() {
  if (!isRemoteDbSyncConfigured()) return false;
  if (!_remoteHydrateSucceeded) {
    try { await ensureRemoteDbHydrated({ forceCheck: true }); } catch (e) { }
    if (!_remoteHydrateSucceeded) {
      console.warn('[Aviora DB] Skipping flushRemoteDbSnapshot because initial remote hydration has not succeeded (prevents overwriting live remote DB).');
      return false;
    }
  }
  if (_remoteFlushInFlight) {
    _remoteFlushQueued = true;
    await _remoteFlushInFlight.catch(() => { });
    if (_remoteFlushInFlight) return _remoteFlushInFlight;
  }
  const provider = getRemoteSyncProvider();
  if (!provider) return false;

  _remoteFlushInFlight = (async () => {
    const snapPath = `${dbPath}.snapshot.${process.pid}`;
    try {
      await _db.backup(snapPath);
      const raw = fs.readFileSync(snapPath);
      const digest = computeBufferSha256(raw);
      const nextRevision = `${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
      const gz = zlib.gzipSync(raw, { level: 6 });
      const ok = await uploadRemoteSnapshotBuffer(provider, gz, nextRevision);
      if (ok) {
        _localSnapshotDigest = digest;
        _localSyncedRevision = nextRevision;
        _lastHydrateCheckAt = Date.now();
      }
      return ok;
    } catch (err) {
      console.warn('Remote DB snapshot flush notice:', err.message);
      return false;
    } finally {
      try { if (fs.existsSync(snapPath)) fs.unlinkSync(snapPath); } catch (e) { }
      _remoteFlushInFlight = null;
      if (_remoteFlushQueued) {
        _remoteFlushQueued = false;
        setImmediate(() => { flushRemoteDbSnapshot().catch(() => { }); });
      }
    }
  })();

  return _remoteFlushInFlight;
}

async function syncRemoteUserAvatar(userId, avatarMeta = {}) {
  const uid = Number(userId);
  if (!uid || !avatarMeta || !avatarMeta.base64Data) return false;
  const provider = getRemoteSyncProvider();
  if (!provider) return false;
  const mimeType = String(avatarMeta.mimeType || 'image/jpeg');
  const base64Data = String(avatarMeta.base64Data || '');
  const fileSize = Number(avatarMeta.fileSize || 0);
  const versionTag = String(avatarMeta.versionTag || Date.now());
  const blobUrl = avatarMeta.blobUrl ? String(avatarMeta.blobUrl).trim() : null;
  const updatedAt = Date.now();

  try {
    if (provider.type === 'postgres') {
      const pool = await ensurePgRemoteSchema(provider.connectionString);
      await pool.query(
        `INSERT INTO aviora_user_avatars (user_id, mime_type, image_data, file_size, version_tag, blob_url, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (user_id) DO UPDATE SET
           mime_type = EXCLUDED.mime_type,
           image_data = EXCLUDED.image_data,
           file_size = EXCLUDED.file_size,
           version_tag = EXCLUDED.version_tag,
           blob_url = EXCLUDED.blob_url,
           updated_at = EXCLUDED.updated_at`,
        [uid, mimeType, base64Data, fileSize, versionTag, blobUrl, updatedAt]
      );
      return true;
    }
    if (provider.type === 'upstash' && typeof fetch === 'function') {
      const payload = JSON.stringify({
        user_id: uid,
        mime_type: mimeType,
        image_data: base64Data,
        file_size: fileSize,
        version_tag: versionTag,
        blob_url: blobUrl,
        updated_at: updatedAt
      });
      const res = await fetch(provider.url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${provider.token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(['SET', `aviora:user_avatar:${uid}`, payload])
      });
      return res.ok;
    }
  } catch (err) {
    console.warn('[Aviora DB] syncRemoteUserAvatar notice:', err.message);
  }
  return false;
}

async function fetchRemoteUserAvatar(userId) {
  const uid = Number(userId);
  if (!uid) return null;
  const provider = getRemoteSyncProvider();
  if (!provider) return null;

  try {
    if (provider.type === 'postgres') {
      const pool = await ensurePgRemoteSchema(provider.connectionString);
      const r = await pool.query(
        'SELECT user_id, mime_type, image_data, file_size, version_tag, blob_url, updated_at FROM aviora_user_avatars WHERE user_id = $1 LIMIT 1',
        [uid]
      );
      return r.rows?.[0] || null;
    }
    if (provider.type === 'upstash' && typeof fetch === 'function') {
      const res = await fetch(provider.url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${provider.token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(['GET', `aviora:user_avatar:${uid}`])
      });
      if (!res.ok) return null;
      const data = await res.json().catch(() => null);
      if (data && data.result && typeof data.result === 'string') {
        return JSON.parse(data.result);
      }
    }
  } catch (err) {
    console.warn('[Aviora DB] fetchRemoteUserAvatar notice:', err.message);
  }
  return null;
}

function checkpointDb() {
  try {
    if (_db) {
      _db.pragma('wal_checkpoint(PASSIVE)');
    }
  } catch (e) { }
}

module.exports = {
  db,
  initSchema,
  checkpointDb,
  resolveConversationId,
  syncRemoteMessageRecord,
  syncRemoteUserRecord,
  normalizeCanonicalEmail,
  ensureAdminAccount,
  ensureKrystelAccount,
  ensureJoshuaAccount,
  ensureKrystelAssignedClass,
  ensureKrystelCurrentTimeClass,
  ensureBuddySeedData,
  ensureInquirySeedData,
  ensureTutorSeedData,
  ensurePaymentSettings,
  ensureAdminModulesSeedData,
  getUserPreferences,
  saveUserPreferences,
  isBlobStorageConfigured,
  handleBlobFailure,
  isRemoteDbSyncConfigured,
  ensureRemoteDbHydrated,
  flushRemoteDbSnapshot,
  syncRemoteUserAvatar,
  fetchRemoteUserAvatar,
  syncRemoteRoomStartTimestamp,
  syncRemoteRoomParticipant,
  fetchRemoteRoomParticipants,
  deleteRemoteRoomParticipant,
  pushRemoteRoomSignal,
  fetchRemoteRoomSignalsSince,
  clearRemoteRoomRealtimeState
};

