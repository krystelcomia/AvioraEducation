const express = require('express');

/**
 * Creates the public Aviora AI Student Assistant router.
 * Accessible to both guest visitors and logged-in users without requiring registration.
 */
module.exports = function createChatbotRouter(deps) {
  const { db } = deps;
  const router = express.Router();

  const STARTER_SUGGESTIONS = [
    'How do I enroll and book a tutor?',
    'What subscription packages and pricing do you offer?',
    'How do PayPal and GCash payments work?',
    'How do I register or fix login issues?',
    'How do I request a certificate or view study notes?',
    'What is Aviora Buddy and how does it work?'
  ];

  function safeParseJson(str, fallback = null) {
    if (!str) return fallback;
    if (typeof str === 'object') return str;
    try {
      return JSON.parse(str);
    } catch (e) {
      return fallback;
    }
  }

  function buildLiveKnowledge() {
    let setup = {
      siteName: 'Aviora Education',
      tagline: 'Your Potential. Your Path. Your Future.',
      contactEmail: 'avioracompany28@gmail.com',
      supportPhone: '+1 (800) 555-AVIO',
      officeAddress: 'Manila, Philippines • Global Online Campus',
      instagramHandle: 'avioraeducationph',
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
        'English & Literature',
        'AP Calculus AB/BC',
        'Physics Mechanics',
        'Organic Chemistry',
        'Python Programming',
        'College Admissions Essays',
        'Algebra & Geometry',
        'SAT / ACT Prep'
      ],
      allowStudentSignup: true,
      allowTutorSignup: true,
      trialEnabled: true
    };

    try {
      const setupRow = db.prepare("SELECT value FROM platform_settings WHERE key = 'aviora_setup_config'").get();
      if (setupRow && setupRow.value) {
        const parsed = safeParseJson(setupRow.value, {});
        if (parsed && typeof parsed === 'object') {
          setup = {
            ...setup,
            ...parsed,
            learningCategories: Array.isArray(parsed.learningCategories) && parsed.learningCategories.length
              ? parsed.learningCategories
              : setup.learningCategories,
            subjects: Array.isArray(parsed.subjects) && parsed.subjects.length
              ? parsed.subjects
              : setup.subjects
          };
        }
      }
    } catch (e) {}

    let plans = [];
    try {
      plans = db.prepare(`
        SELECT plan_key, name, lessons_count, validity_days, duration_minutes, badge, description, is_trial
        FROM subscription_plans
        WHERE is_active = 1
        ORDER BY sort_order ASC, id ASC
      `).all();
    } catch (e) {}

    if (!plans.length) {
      plans = [
        { plan_key: 'trial', name: 'Trial Lesson (25-Min or 50-Min)', lessons_count: 1, validity_days: 60, duration_minutes: 25, is_trial: 1 },
        { plan_key: '4_lessons', name: 'Starter Tier: 4 Lessons', lessons_count: 4, validity_days: 30, duration_minutes: 50, is_trial: 0 },
        { plan_key: '8_lessons', name: 'Mastery Tier: 8 Lessons', lessons_count: 8, validity_days: 30, duration_minutes: 50, is_trial: 0 },
        { plan_key: '12_lessons', name: 'Honors Tier: 12 Lessons', lessons_count: 12, validity_days: 60, duration_minutes: 50, is_trial: 0 },
        { plan_key: '16_lessons', name: '16 Lessons Package', lessons_count: 16, validity_days: 60, duration_minutes: 50, is_trial: 0 },
        { plan_key: '20_lessons', name: '20 Lessons Package', lessons_count: 20, validity_days: 60, duration_minutes: 50, is_trial: 0 }
      ];
    }

    let tutorSummary = {
      count: 0,
      minRate: null,
      maxRate: null,
      activeSubjects: [],
      sampleTutors: []
    };
    try {
      const tutorRows = db.prepare(`
        SELECT u.name, tp.subjects, tp.hourly_rate, tp.rating
        FROM tutor_profiles tp
        JOIN users u ON tp.user_id = u.id
        LEFT JOIN teacher_applications ta ON ta.user_id = tp.user_id
        WHERE tp.is_active = 1 AND u.status = 'active'
          AND (ta.status = 'approved' OR ta.id IS NULL)
        ORDER BY tp.rating DESC, tp.reviews_count DESC
      `).all();

      tutorSummary.count = tutorRows.length;
      const subjSet = new Set();
      const rates = [];
      for (const r of tutorRows) {
        if (Number(r.hourly_rate) > 0) rates.push(Number(r.hourly_rate));
        const rawSubj = String(r.subjects || '');
        let list = [];
        if (rawSubj.trim().startsWith('[')) {
          const parsed = safeParseJson(rawSubj, []);
          if (Array.isArray(parsed)) list = parsed;
        } else {
          list = rawSubj.split(',');
        }
        list.map(s => String(s || '').trim()).filter(Boolean).forEach(s => subjSet.add(s));
      }
      if (rates.length) {
        tutorSummary.minRate = Math.min(...rates);
        tutorSummary.maxRate = Math.max(...rates);
      }
      tutorSummary.activeSubjects = Array.from(subjSet).slice(0, 14);
      tutorSummary.sampleTutors = tutorRows.slice(0, 4).map(t => `${t.name} ($${Number(t.hourly_rate || 45).toFixed(0)}/hr)`);
    } catch (e) {}

    let payment = {
      paypalEmail: 'snmanalo26@gmail.com',
      gcashHolder: 'ST******E N****E M.',
      gcashNumber: '09945586658'
    };
    try {
      const payRow = db.prepare('SELECT paypal_email, paypal_business_email, gcash_holder_name, gcash_number FROM payment_settings WHERE id = 1').get();
      if (payRow) {
        payment.paypalEmail = payRow.paypal_email || payRow.paypal_business_email || payment.paypalEmail;
        payment.gcashHolder = payRow.gcash_holder_name || payment.gcashHolder;
        payment.gcashNumber = payRow.gcash_number || payment.gcashNumber;
      }
    } catch (e) {}

    return { setup, plans, tutorSummary, payment };
  }

  function normalizeText(str) {
    return String(str || '')
      .toLowerCase()
      .replace(/['’]/g, '')
      .replace(/[^a-z0-9\s$+#]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function isFollowUpMessage(norm) {
    if (!norm) return false;
    const words = norm.split(' ').filter(Boolean);
    if (words.length <= 10 && /\b(it|that|this|they|them|those)\b/.test(norm) && /\b(rules?|price|cost|much|long|expire|expiry|valid|validity|work|works|access|join|book|pay|refund|cancel|details?|more)\b/.test(norm)) {
      return true;
    }
    if (words.length <= 5 && /\b(price|cost|how much|how long|expire|expiry|where|details?)\b/.test(norm)) {
      return true;
    }
    return /^(what about|how about|and how|and what|tell me more|explain more|can you clarify)\b/.test(norm);
  }

  function buildTopicCatalog() {
    return [
      {
        id: 'account_signup',
        patterns: [
          { phrase: 'create an account', weight: 4.5 },
          { phrase: 'create account', weight: 4.5 },
          { phrase: 'sign up', weight: 4.2 },
          { phrase: 'signup', weight: 4.2 },
          { phrase: 'register', weight: 3.5 },
          { phrase: 'registration', weight: 3.8 },
          { phrase: 'make an account', weight: 4.2 },
          { phrase: 'how to join', weight: 3.6 },
          { phrase: 'google account', weight: 3.0 },
          { phrase: 'facebook', weight: 2.8 },
          { phrase: 'linked account', weight: 3.2 },
          { phrase: 'guest', weight: 2.2 },
          { phrase: 'without an account', weight: 3.2 },
          { phrase: 'new account', weight: 3.6 }
        ],
        links: [
          { label: 'Create Account', href: '#signup' },
          { label: 'Log In', href: '#login' }
        ],
        followUps: [
          'What are the password rules for sign up?',
          'How do I enroll and book a tutor?',
          'Can I browse without creating an account?'
        ],
        buildReply: (live, norm) => {
          if (/\b(without an account|guest|browse only|need an account|do i need to register)\b/.test(norm)) {
            return [
              `You can freely explore the **${live.setup.siteName}** homepage, About page, How It Works guide, Tutors Directory, Subscription Packages, and chat with this AI Assistant as a **guest without registering**.`,
              `To book 1-on-1 classes, purchase a subscription or Trial Lesson, use Aviora Buddy ($6), spin the Daily Lucky Wheel, or access your Student Portal and certificates, you will need a free **Student / Parent** account (` + (live.setup.allowStudentSignup ? 'sign-ups are open' : 'student sign-ups are currently paused') + ').'
            ].join('\n\n');
          }
          return [
            `**How to Create an Account on ${live.setup.siteName}:**`,
            `• **Step 1 (Account Details):** Open **Sign Up** (` + '`#signup`' + `), choose **Student / Parent** (or **Prospective Tutor** if applying to teach), enter your Full Name and Email Address, and create a strong password meeting **at least 3 of 5 criteria** (8+ characters, uppercase letter, lowercase letter, number, special character).`,
            `• **Step 2 (Profile & Location Setup):** Add an optional phone number, select your Country/Region (which auto-configures your timezone, currency, and language), and enter your grade level, school, or learning goals.`,
            `• **Google & Facebook Option:** You can also start registration using the **Google** or **Facebook** icons on #signup, then review the pre-filled details and supply any remaining fields (such as email for Facebook and your password) to finish creating your account.`
          ].join('\n\n');
        }
      },
      {
        id: 'login_password',
        patterns: [
          { phrase: 'log in', weight: 4.0 },
          { phrase: 'login', weight: 4.0 },
          { phrase: 'sign in', weight: 4.0 },
          { phrase: 'forgot password', weight: 4.8 },
          { phrase: 'reset password', weight: 4.8 },
          { phrase: 'cant log in', weight: 4.8 },
          { phrase: 'cannot log in', weight: 4.8 },
          { phrase: 'cant sign in', weight: 4.6 },
          { phrase: 'locked out', weight: 4.4 },
          { phrase: 'password issue', weight: 4.5 },
          { phrase: 'login issue', weight: 4.6 },
          { phrase: 'verification code', weight: 4.0 },
          { phrase: 'suspended', weight: 3.8 },
          { phrase: 'invalid password', weight: 4.2 },
          { phrase: 'wrong password', weight: 4.2 }
        ],
        links: [
          { label: 'Go to Log In', href: '#login' },
          { label: 'Reset Password', href: '#forgot-password' },
          { label: 'Contact Support', href: '#contact' }
        ],
        followUps: [
          'How do I create a new account?',
          'How do I contact the administrator?',
          'How do Google and Facebook logins work?'
        ],
        buildReply: (live) => [
          `**Troubleshooting Login & Password Issues:**`,
          `• **Forgot Password:** Click **Forgot Password** (` + '`#forgot-password`' + `) from the Log In page, enter your registered email address, and submit the **6-digit verification code** sent to your email to set a new password. *(Tip: check your Gmail **Spam / Promotions** folder if the code does not appear in your primary inbox.)*`,
          `• **Linked Google / Facebook Sign-In:** Social login requires your Google or Facebook account to already be registered or linked on Aviora. If you see an account confirmation prompt, verify the displayed account belongs to you before confirming.`,
          `• **Restricted or Suspended Account:** Suspended or restricted accounts can still sign in to view records, while active bookings are paused. Reach out via the **Send Us an Inquiry** form (` + '`#contact`' + `) or email **${live.setup.contactEmail}** for assistance.`
        ].join('\n\n')
      },
      {
        id: 'enrollment_booking',
        patterns: [
          { phrase: 'enroll', weight: 4.2 },
          { phrase: 'enrollment', weight: 4.4 },
          { phrase: 'book a tutor', weight: 4.6 },
          { phrase: 'book a lesson', weight: 4.6 },
          { phrase: 'book class', weight: 4.2 },
          { phrase: 'how to book', weight: 4.4 },
          { phrase: 'schedule a class', weight: 4.2 },
          { phrase: 'schedule session', weight: 4.0 },
          { phrase: 'find a tutor', weight: 4.0 },
          { phrase: 'reschedule', weight: 3.6 },
          { phrase: 'start learning', weight: 3.6 },
          { phrase: '1 on 1', weight: 3.0 }
        ],
        links: [
          { label: 'Browse Tutors', href: '#tutors' },
          { label: 'View Subscriptions', href: '#subscriptions' }
        ],
        followUps: [
          'What subscription packages and pricing do you offer?',
          'How do PayPal and GCash payments work?',
          'What is the rescheduling and cancellation policy?'
        ],
        buildReply: (live) => [
          `**How Enrollment & 1-on-1 Lesson Booking Work on ${live.setup.siteName}:**`,
          `1. **Create / Log In to a Student Account:** Sign up for free in 2 quick steps (` + '`#signup`' + `).`,
          `2. **Choose a Vetted Educator (` + '`#tutors`' + `):** Filter our ${live.tutorSummary.count || 'approved'} active tutors by subject, grade level, budget slider, rating, or experience, and inspect their credentials and weekly timetable.`,
          `3. **Book & Schedule (` + '`#book-lesson`' + `):** Select your tutor, date/time slot, subject, and lesson topics. Standard lessons run **50 minutes** (or **25 / 50 minutes** for a 1-time Trial Lesson).`,
          `4. **Checkout Upfront:** Complete booking using a Subscription Credit, Aviora Wallet balance, or direct **PayPal / GCash** transfer with proof upload. You can reschedule sessions with at least **3 hours advance notice** without losing your credit.`
        ].join('\n\n')
      },
      {
        id: 'courses_subjects',
        patterns: [
          { phrase: 'courses', weight: 4.0 },
          { phrase: 'course', weight: 3.4 },
          { phrase: 'subjects', weight: 4.2 },
          { phrase: 'subject', weight: 3.5 },
          { phrase: 'classes offered', weight: 4.2 },
          { phrase: 'what can i learn', weight: 4.2 },
          { phrase: 'what do you teach', weight: 4.2 },
          { phrase: 'curriculum', weight: 3.8 },
          { phrase: 'tutors', weight: 3.2 },
          { phrase: 'hourly rate', weight: 3.4 },
          { phrase: 'english', weight: 2.4 },
          { phrase: 'math', weight: 2.5 },
          { phrase: 'calculus', weight: 2.8 },
          { phrase: 'physics', weight: 2.8 },
          { phrase: 'chemistry', weight: 2.8 },
          { phrase: 'coding', weight: 2.8 },
          { phrase: 'python', weight: 2.8 },
          { phrase: 'sat', weight: 2.6 },
          { phrase: 'grade level', weight: 3.0 }
        ],
        links: [
          { label: 'Explore Tutors & Subjects', href: '#tutors' },
          { label: 'How Aviora Works', href: '#how-it-works' }
        ],
        followUps: [
          'What subscription packages and pricing do you offer?',
          'What learning materials are included in classes?',
          'How do I enroll and book a tutor?'
        ],
        buildReply: (live) => {
          const catList = live.setup.learningCategories.slice(0, 7).join(', ');
          const activeList = live.tutorSummary.activeSubjects.length
            ? live.tutorSummary.activeSubjects.join(', ')
            : live.setup.subjects.join(', ');
          const rateLine = (live.tutorSummary.minRate && live.tutorSummary.maxRate)
            ? `Current approved educators have hourly rates ranging from **$${live.tutorSummary.minRate} to $${live.tutorSummary.maxRate}/hr** across three tier benchmarks: **Academic Fellows ($35–$50/hr)**, **Master Mentors ($55–$80/hr)**, and **Distinguished Faculty ($85–$130+/hr)**.`
            : `Tutor rates follow transparent benchmarks: **Academic Fellows ($35–$50/hr)**, **Master Mentors ($55–$80/hr)**, and **Distinguished Faculty ($85–$130+/hr)**.`;
          return [
            `**Courses, Subjects & Tutors on ${live.setup.siteName}:**`,
            `Beginning with English language instruction and expanding across specialized STEM and humanities fields, Aviora offers customized 1-on-1 instruction across Elementary, Middle School, High School, AP/IB, Collegiate, and Test Prep levels.`,
            `• **Learning Categories:** ${catList}`,
            `• **Active Subjects Currently Offered:** ${activeList}`,
            `• **Verified Faculty & Rates:** We currently have **${live.tutorSummary.count}** approved active tutors in the public directory. ${rateLine}`
          ].join('\n\n');
        }
      },
      {
        id: 'subscriptions_pricing',
        patterns: [
          { phrase: 'subscription', weight: 4.5 },
          { phrase: 'subscriptions', weight: 4.5 },
          { phrase: 'package', weight: 3.8 },
          { phrase: 'packages', weight: 3.8 },
          { phrase: 'pricing', weight: 4.4 },
          { phrase: 'price', weight: 3.6 },
          { phrase: 'how much', weight: 3.8 },
          { phrase: 'cost', weight: 3.5 },
          { phrase: 'trial lesson', weight: 4.6 },
          { phrase: 'trial class', weight: 4.4 },
          { phrase: 'free trial', weight: 4.4 },
          { phrase: '4 lessons', weight: 4.0 },
          { phrase: '8 lessons', weight: 4.0 },
          { phrase: '12 lessons', weight: 4.0 },
          { phrase: '16 lessons', weight: 4.0 },
          { phrase: '20 lessons', weight: 4.0 },
          { phrase: 'expire', weight: 3.4 },
          { phrase: 'validity', weight: 3.8 },
          { phrase: 'plans', weight: 3.6 }
        ],
        links: [
          { label: 'View Subscriptions', href: '#subscriptions' },
          { label: 'Browse Tutors', href: '#tutors' }
        ],
        followUps: [
          'How do PayPal and GCash payments work?',
          'What is the refund and rescheduling policy?',
          'How do I enroll and book a tutor?'
        ],
        buildReply: (live) => {
          const planLines = live.plans.map(p => {
            const durText = p.is_trial ? '25-min or 50-min choice, 1-time use per account' : `${p.lessons_count} × ${p.duration_minutes || 50}-min 1-on-1 lessons`;
            return `• **${p.name}** — ${durText} (**${p.validity_days}-day validity**)`;
          }).join('\n');
          return [
            `**Aviora Subscription Packages & Pricing:**`,
            `Package totals are calculated dynamically at setup from your chosen package size and your selected tutor's hourly/subject rate (minus any eligible voucher discount), paid upfront with zero hidden recurring charges:`,
            planLines,
            `• **Validity & Expiration Windows:** 4-lesson and 8-lesson packages expire in **30 calendar days**; Trial lessons and 12-, 16-, and 20-lesson packages expire in **60 calendar days**. Unused lessons lapse after expiration and the subscription resets so you can avail a new package.`
          ].join('\n\n');
        }
      },
      {
        id: 'payments_billing',
        patterns: [
          { phrase: 'payment', weight: 4.2 },
          { phrase: 'payments', weight: 4.2 },
          { phrase: 'paypal', weight: 4.8 },
          { phrase: 'gcash', weight: 4.8 },
          { phrase: 'qr code', weight: 4.2 },
          { phrase: 'upload proof', weight: 4.2 },
          { phrase: 'payment proof', weight: 4.5 },
          { phrase: 'invoice', weight: 4.0 },
          { phrase: 'invoices', weight: 4.0 },
          { phrase: 'voucher', weight: 4.0 },
          { phrase: 'discount', weight: 3.6 },
          { phrase: 'wallet', weight: 3.8 },
          { phrase: 'how to pay', weight: 4.5 },
          { phrase: 'billing', weight: 4.0 }
        ],
        links: [
          { label: 'View Subscriptions', href: '#subscriptions' },
          { label: 'Contact Billing Support', href: '#contact' }
        ],
        followUps: [
          'What is the refund and rescheduling policy?',
          'What subscription packages and pricing do you offer?',
          'What is Aviora Buddy and how does it work?'
        ],
        buildReply: (live) => [
          `**Payments, Invoices, Vouchers & Aviora Wallet:**`,
          `• **Accepted Payment Channels:** You can pay upfront via **PayPal** (` + '`' + live.payment.paypalEmail + '`' + `), **GCash** (` + '`' + live.payment.gcashNumber + '`' + ` — ${live.payment.gcashHolder}) or **QR Code**, active **Subscription Credits**, or your **Aviora Wallet** balance.`,
          `• **Proof Submission & Verification:** When paying via PayPal or GCash, send the exact invoice amount, enter your reference ID, and upload your receipt screenshot in #book-lesson or **Student Portal → PayPal Invoices**. Administrators verify payment proof before confirming bookings—if proof is declined, you can retry uploading in the invoice modal.`,
          `• **Vouchers & Aviora Wallet:** Valid promo/Lucky Wheel vouchers can be applied at checkout. **Aviora Wallet credits** (from eligible cancellations or partner no-shows) can be applied to future bookings and are non-withdrawable.`
        ].join('\n\n')
      },
      {
        id: 'refund_reschedule',
        patterns: [
          { phrase: 'refund', weight: 4.8 },
          { phrase: 'refunds', weight: 4.8 },
          { phrase: 'money back', weight: 4.5 },
          { phrase: 'no refund', weight: 4.5 },
          { phrase: 'cancel lesson', weight: 4.2 },
          { phrase: 'cancellation policy', weight: 4.6 },
          { phrase: 'reschedule', weight: 4.4 },
          { phrase: '3 hour', weight: 4.0 },
          { phrase: '3 hours', weight: 4.0 },
          { phrase: 'no show', weight: 4.2 },
          { phrase: 'miss class', weight: 4.0 },
          { phrase: 'missed lesson', weight: 4.0 }
        ],
        links: [
          { label: 'View Package Policies', href: '#subscriptions' },
          { label: 'Contact Support', href: '#contact' }
        ],
        followUps: [
          'How do PayPal and GCash payments work?',
          'What is Aviora Buddy and how does it work?'
        ],
        buildReply: () => [
          `**Refund, Rescheduling & Attendance Policies:**`,
          `• **Strict No-Refund Policy:** All subscription packages (4, 8, 12, 16, or 20 lessons) and trial enrollments are **strictly non-refundable** once purchased or activated. Unused lessons expire at the end of their 30-day or 60-day validity window.`,
          `• **3-Hour Rescheduling Notice (1-on-1 Classes):** You may cancel or reschedule booked sessions with at least **3 hours advance notice** prior to start time without losing your lesson credit.`,
          `• **Aviora Buddy ($6 Duo Call) Policy:** Cancellations made **>=3 hours prior** qualify for an in-app wallet credit, and if you attend while your partner does not show up, you receive a **$6 non-withdrawable in-app wallet refund**. Absence without >=3 hours notice forfeits the fee.`
        ].join('\n\n')
      },
      {
        id: 'certifications',
        patterns: [
          { phrase: 'certificate', weight: 4.8 },
          { phrase: 'certificates', weight: 4.8 },
          { phrase: 'certification', weight: 4.8 },
          { phrase: 'certifications', weight: 4.8 },
          { phrase: 'verify certificate', weight: 4.8 },
          { phrase: 'certificate id', weight: 4.5 },
          { phrase: 'avi cert', weight: 4.6 },
          { phrase: 'achievement', weight: 3.6 },
          { phrase: 'achievements', weight: 3.6 },
          { phrase: 'diploma', weight: 2.6 }
        ],
        links: [
          { label: 'Student Portal', href: '#student-portal' }
        ],
        followUps: [
          'What learning materials are included?',
          'How do I enroll and book a tutor?'
        ],
        buildReply: () => [
          `**Official Certifications & Student Achievements:**`,
          `• **Requesting a Certificate:** After completing a course or learning program, signed-in students can open **Student Portal (` + '`#student-portal`' + `) → Official Certifications & Recognition** and click **+ Request Certificate** with the course title, program type, and completion date.`,
          `• **Issuance & PDF Download:** Once reviewed and approved by the administrator, your verified certificate is issued with a unique verification code (e.g., ` + '`AVI-CERT-...`' + `) and can be downloaded directly as an official **PDF**.`,
          `• **Authenticity Verification:** Anyone can confirm a certificate's authenticity using **Verify Certificate ID** inside the Certifications section (` + '`/api/certifications/verify/:code`' + `).`
        ].join('\n\n')
      },
      {
        id: 'learning_materials_classroom',
        patterns: [
          { phrase: 'learning material', weight: 4.8 },
          { phrase: 'learning materials', weight: 4.8 },
          { phrase: 'study material', weight: 4.6 },
          { phrase: 'study materials', weight: 4.6 },
          { phrase: 'study notes', weight: 4.6 },
          { phrase: 'lesson summary', weight: 4.6 },
          { phrase: 'lesson notes', weight: 4.4 },
          { phrase: 'transcript', weight: 4.4 },
          { phrase: 'transcripts', weight: 4.4 },
          { phrase: 'virtual classroom', weight: 4.2 },
          { phrase: 'video call', weight: 3.6 },
          { phrase: 'screen share', weight: 4.0 },
          { phrase: 'whiteboard', weight: 3.8 },
          { phrase: 'resources', weight: 3.4 },
          { phrase: 'syllabus', weight: 3.4 }
        ],
        links: [
          { label: 'How It Works', href: '#how-it-works' },
          { label: 'Student Portal', href: '#student-portal' }
        ],
        followUps: [
          'How do I request a certificate?',
          'What is Aviora Buddy and how does it work?'
        ],
        buildReply: () => [
          `**Learning Materials, Virtual Classroom & Study Notes:**`,
          `• **Inside Live 1-on-1 Classrooms:** Sessions include HD video/audio, **live screen sharing**, **in-class chat**, and **auto-generated tutor voice transcripts** (which can be copied or downloaded).`,
          `• **Post-Class Study Notes & Transcripts:** After class, instructors save **AI-assisted Lesson Summaries & Study Notes** and written feedback straight to your **Student Portal (` + '`#student-portal`' + `) → Lesson History & Academic Records** for ongoing review.`,
          `• **Bespoke Study Resources:** Through **Diagnostic Curriculum Mapping**, tutors tailor problem sets, concept schematics, study blueprints, and exam practice drills specifically to your school syllabus, AP/IB exam, or SAT/ACT goals.`
        ].join('\n\n')
      },
      {
        id: 'aviora_buddy',
        patterns: [
          { phrase: 'aviora buddy', weight: 5.0 },
          { phrase: 'buddy', weight: 4.2 },
          { phrase: 'peer co learning', weight: 4.5 },
          { phrase: 'co learning', weight: 4.2 },
          { phrase: 'join with code', weight: 4.4 },
          { phrase: 'quiz bee', weight: 3.8 },
          { phrase: 'math duel', weight: 3.8 },
          { phrase: '$6', weight: 3.4 }
        ],
        links: [
          { label: 'Explore Aviora Buddy', href: '#aviora-buddy' }
        ],
        followUps: [
          'What is the Aviora Buddy refund policy?',
          'What subscription packages and pricing do you offer?'
        ],
        buildReply: () => [
          `**Aviora Buddy ($6 Flat-Rate Peer Co-Learning):**`,
          `• **Format:** Connects **2 students** in a dynamic **30-minute live call** (without a tutor) for a **$6 flat rate**. Bookings start in pending status while the **administrator pairs students** and sends the confirmed date, time, and **Join with Code** access key.`,
          `• **Interactive Activities:** Includes Academic Quiz Bees, Math Equation Duels, Vocabulary Scrambles, Concept Memory Matching, discussion prompts, collaborative whiteboard sketching, and live chat.`,
          `• **Attendance Rule:** If you attend and your partner does not show up, you receive a **$6 non-withdrawable credit** in your Aviora Wallet; cancellations >=3 hours ahead also qualify for wallet credit, while missing with <3 hours notice forfeits the fee.`
        ].join('\n\n')
      },
      {
        id: 'lucky_wheel',
        patterns: [
          { phrase: 'lucky wheel', weight: 4.8 },
          { phrase: 'spin wheel', weight: 4.8 },
          { phrase: 'spin and win', weight: 4.8 },
          { phrase: 'daily spin', weight: 4.6 },
          { phrase: 'rewards', weight: 3.4 },
          { phrase: 'bonus spin', weight: 4.4 }
        ],
        links: [
          { label: 'Visit Lucky Wheel on Home', href: '#home' }
        ],
        followUps: [
          'How do I redeem or use rewards in booking?',
          'What subscription packages and pricing do you offer?'
        ],
        buildReply: () => [
          `**Aviora Daily Lucky Wheel:**`,
          `• Registered students receive **1 complimentary spin every day**, resetting automatically at midnight (00:00).`,
          `• Rewards—such as **+1 Bonus Spins**, trial session perks, and academic mentorship bonuses—sync directly to your signed-in student account.`
        ].join('\n\n')
      },
      {
        id: 'website_features',
        patterns: [
          { phrase: 'website features', weight: 4.6 },
          { phrase: 'features', weight: 4.0 },
          { phrase: 'student portal', weight: 4.2 },
          { phrase: 'dashboard', weight: 3.6 },
          { phrase: 'dark mode', weight: 4.2 },
          { phrase: 'light mode', weight: 4.0 },
          { phrase: 'language', weight: 3.6 },
          { phrase: 'calendar', weight: 3.4 },
          { phrase: 'notifications', weight: 3.6 },
          { phrase: 'what can i do on this website', weight: 4.4 },
          { phrase: 'how does aviora work', weight: 4.4 },
          { phrase: 'how it works', weight: 4.2 }
        ],
        links: [
          { label: 'How Aviora Works', href: '#how-it-works' },
          { label: 'Student Portal', href: '#student-portal' }
        ],
        followUps: [
          'How do I enroll and book a tutor?',
          'How do I request a certificate or view study notes?',
          'What is Aviora Buddy and how does it work?'
        ],
        buildReply: () => [
          `**Key Features of the Aviora Education Platform:**`,
          `• **Vetted Tutor Directory (` + '`#tutors`' + `):** Search & filter educators by subject, grade, price, rating, and availability, or message tutors directly.`,
          `• **Student Portal (` + '`#student-portal`' + `):** Interactive scheduling calendar (with unavailable-hour blocking), lesson status tracker, HD 1-on-1 live classrooms, downloadable transcripts & Lesson Summaries, Official Certifications (` + '`AVI-CERT-...`' + ` PDFs), PayPal/GCash invoices, Aviora Wallet, and star ratings/reviews.`,
          `• **Personalization & Alerts:** Real-time Gmail & in-app notifications, plus per-account **Dark / Light Mode** and **Language preferences** inside Account Settings once logged in.`,
          `• **Extras:** **$6 Aviora Buddy** duo peer rooms and the **Daily Lucky Wheel** on Home.`
        ].join('\n\n')
      },
      {
        id: 'tutor_onboarding',
        patterns: [
          { phrase: 'become a tutor', weight: 4.8 },
          { phrase: 'apply as a tutor', weight: 4.8 },
          { phrase: 'apply as tutor', weight: 4.8 },
          { phrase: 'teach on aviora', weight: 4.8 },
          { phrase: 'teacher application', weight: 4.6 },
          { phrase: 'prospective tutor', weight: 4.4 },
          { phrase: 'intro video', weight: 4.0 },
          { phrase: 'introductory video', weight: 4.0 }
        ],
        links: [
          { label: 'Sign Up as Prospective Tutor', href: '#signup' },
          { label: 'How It Works (Educators)', href: '#how-it-works' }
        ],
        followUps: [
          'What credentials are required for tutors?',
          'How do I contact the administrator?'
        ],
        buildReply: (live) => [
          `**Applying as an Educator on ${live.setup.siteName}:**`,
          `1. Register on **Sign Up (` + '`#signup`' + `)** with the **Prospective Tutor** role (` + (live.setup.allowTutorSignup ? 'educator applications are currently open' : 'educator applications are currently paused') + `).`,
          `2. Complete the **Tutor Credential Application (` + '`#teacher-application`' + `)** by providing your academic qualifications and uploading your **resume**, **degree diploma**, and **3-minute introductory video** stating your name and credentials.`,
          `3. Your application undergoes **administrative review and a scheduled virtual interview**. Once approved, you can accept student requests and set your hourly/subject rates.`
        ].join('\n\n')
      },
      {
        id: 'about_contact',
        patterns: [
          { phrase: 'contact', weight: 4.2 },
          { phrase: 'support', weight: 4.0 },
          { phrase: 'administrator', weight: 4.2 },
          { phrase: 'admin', weight: 3.6 },
          { phrase: 'help desk', weight: 4.2 },
          { phrase: 'customer service', weight: 4.2 },
          { phrase: 'email address', weight: 3.4 },
          { phrase: 'instagram', weight: 4.2 },
          { phrase: 'founders', weight: 4.4 },
          { phrase: 'founder', weight: 4.4 },
          { phrase: 'about aviora', weight: 4.6 },
          { phrase: 'what is aviora', weight: 4.6 },
          { phrase: 'tell me about aviora', weight: 4.6 },
          { phrase: 'aviora education', weight: 3.4 },
          { phrase: 'mission', weight: 4.2 },
          { phrase: 'vision', weight: 4.2 },
          { phrase: 'hours', weight: 3.4 },
          { phrase: 'where are you located', weight: 4.2 },
          { phrase: 'inquiry', weight: 4.2 },
          { phrase: 'human', weight: 3.6 },
          { phrase: 'talk to someone', weight: 4.2 }
        ],
        links: [
          { label: 'Go to Contact & Inquiry', href: '#contact' },
          { label: 'About Aviora Education', href: '#about' }
        ],
        followUps: [
          'How do I enroll and book a tutor?',
          'What subscription packages and pricing do you offer?',
          'I am having trouble logging in'
        ],
        buildReply: (live) => [
          `**About ${live.setup.siteName} & Support Contact:**`,
          `• **Overview & Leadership:** Founded by **Stephanie Manalo**, Aviora Education ("Learning Beyond Borders") originated in the Philippines to connect global learners with verified educators through accessible, personalized online mentorship.`,
          `• **Official Support Email:** ` + live.setup.contactEmail,
          `• **Advisory & Support Hours:** Monday – Saturday, **8:00 AM – 8:00 PM (PHT)**`,
          `• **Instagram:** @${live.setup.instagramHandle}`,
          `• **Send an Inquiry Directly:** Visit **About → Contact (` + '`#contact`' + `)** to submit the **Send Us an Inquiry** form—messages are routed straight to our administrator.`
        ].join('\n\n')
      }
    ];
  }

  function scoreTopics(norm, topics) {
    const scored = [];
    const tokens = new Set(norm.split(' ').filter(t => t.length >= 2));

    for (const topic of topics) {
      let score = 0;
      for (const item of topic.patterns) {
        const p = item.phrase;
        if (norm === p) {
          score += item.weight * 1.6;
        } else if (norm.includes(p)) {
          score += item.weight;
        } else {
          // Partial multi-word token overlap
          const parts = p.split(' ').filter(w => w.length >= 3);
          if (parts.length > 1) {
            const matchedParts = parts.filter(w => tokens.has(w)).length;
            if (matchedParts === parts.length) score += item.weight * 0.85;
          }
        }
      }
      if (score > 0) scored.push({ topic, score });
    }

    scored.sort((a, b) => b.score - a.score);
    return scored;
  }

  function buildSupportEscalationReply(live, reasonNote = '') {
    const prefix = reasonNote
      ? reasonNote
      : `I want to make sure you get accurate information—I don't have verified details on that specific question in Aviora Education's website knowledge base.`;
    return {
      reply: [
        prefix,
        `To avoid giving you incorrect details, please reach out to **${live.setup.siteName}'s administrator and support team**, who will be glad to assist you directly:`,
        `• **Submit an In-App Inquiry:** Open **About → Contact Us (` + '`#contact`' + `)** and fill out the **Send Us an Inquiry** form.\n• **Official Email:** **${live.setup.contactEmail}**\n• **Support Hours:** Monday – Saturday, 8:00 AM – 8:00 PM (PHT)`
      ].join('\n\n'),
      topicId: 'support_escalation',
      knownAnswer: false,
      links: [
        { label: 'Send Us an Inquiry', href: '#contact' },
        { label: 'About Aviora', href: '#about' }
      ],
      suggestions: STARTER_SUGGESTIONS.slice(0, 4)
    };
  }

  function detectGreetingOrThanks(norm) {
    if (!norm) return null;
    if (/^(hi|hello|hey|good morning|good afternoon|good evening|kumusta|yo|greetings)(\s+aviora|\s+there|\s+ai|\s+assistant)?$/.test(norm)) {
      return {
        type: 'greeting',
        reply: `Hello! I'm the **Aviora AI Student Assistant**. Whether you are browsing as a guest or already have an account, I can help with enrollment, courses, subscriptions, PayPal/GCash payments, registration, login help, certifications, learning materials, and Aviora Buddy.\n\nWhat would you like to know today?`,
        suggestions: STARTER_SUGGESTIONS.slice(0, 4)
      };
    }
    if (/^(who are you|what are you|what can you do|help me|what can you help with)/.test(norm)) {
      return {
        type: 'capabilities',
        reply: `I am **Aviora Education's AI Student Assistant**.\n\nI can answer questions grounded directly in Aviora Education's live website features and policies—including:\n• Account sign-up, Google/Facebook linking, and login/password troubleshooting\n• Enrolling, browsing tutors, and booking 1-on-1 lessons\n• Subscription packages (Trial, 4, 8, 12, 16, and 20 lessons) & validity rules\n• PayPal, GCash, QR payments, proof uploads, and Aviora Wallet credits\n• Official PDF certificates, lesson summaries, transcripts, and **$6 Aviora Buddy** sessions`,
        suggestions: STARTER_SUGGESTIONS.slice(0, 4)
      };
    }
    if (/^(thanks|thank you|thx|ty|appreciated|got it|okay thanks|ok thank you)(\s+.*)?$/.test(norm) && norm.length <= 40) {
      return {
        type: 'thanks',
        reply: `You're very welcome! If you have any more questions about Aviora Education—such as courses, enrollment, payments, or certificates—just ask anytime.`,
        suggestions: STARTER_SUGGESTIONS.slice(0, 3)
      };
    }
    return null;
  }

  function detectOutOfKnowledgeRequest(norm) {
    // Questions asking for private billing actions/exceptions, non-existent channels, or external services
    if (/\b(refund my money|give me a refund|custom discount|waive|exception|scholarship|financial aid|student loan|campus dorm|physical classroom address|walk in office|mobile app download|ios app|android app|apk|crypto|bitcoin)\b/.test(norm)) {
      return true;
    }
    return false;
  }

  async function tryOptionalLlmReply({ message, history, live, deterministicMatch }) {
    const geminiKey = (process.env.GEMINI_API_KEY || '').trim();
    const openAiKey = (process.env.OPENAI_API_KEY || '').trim();
    if (!geminiKey && !openAiKey) return null;

    const plansText = live.plans
      .map(p => `- ${p.name} (${p.lessons_count} lessons, ${p.duration_minutes}m, ${p.validity_days}-day validity)`)
      .join('\n');

    const systemContext = `You are the official Aviora AI Student Assistant for ${live.setup.siteName}.
Answer ONLY using the verified Aviora Education facts below. Never invent prices, policies, features, external links, or user account data.
If the user asks something outside these verified facts, private/account-specific troubleshooting, or unrelated to Aviora Education, respond with EXACTLY the token: [ESCALATE_SUPPORT]

Verified Live Facts:
- Mission & Identity: "${live.setup.tagline}" Founded by Stephanie Manalo, rooted in the Philippines, serving learners globally.
- Guest Access: Visitors can browse Home, About (#about), How It Works (#how-it-works), Tutors (#tutors), Subscriptions (#subscriptions), and chat with this assistant without an account. Booking, payments, Buddy ($6), Lucky Wheel, certifications, and portals require an account.
- Sign Up (#signup): 2 steps. Role: Student / Parent or Prospective Tutor. Password needs >=3 of 5 rules (8+ chars, uppercase, lowercase, number, special char). Google OAuth & Facebook OAuth supported on Sign Up and Log In; Facebook pre-fills the device's logged-in profile name so users enter remaining details (email & password).
- Login Help: Forgot Password (#forgot-password) sends a 6-digit email verification code (advise checking Spam folder). Suspended/restricted accounts can still sign in and contact admin via Inquiry form.
- Courses & Tutors (#tutors): ${live.tutorSummary.count} approved active tutors. Categories: ${live.setup.learningCategories.join(', ')}. Active subjects: ${(live.tutorSummary.activeSubjects.length ? live.tutorSummary.activeSubjects : live.setup.subjects).join(', ')}. Rate benchmarks: Academic Fellows ($35-$50/hr), Master Mentors ($55-$80/hr), Distinguished Faculty ($85-$130+/hr).
- Packages (#subscriptions):
${plansText}
- Package Policy: Total price calculated from package size & selected tutor's rate minus vouchers. Upfront payment required. Strict No-Refund Policy on subscriptions & trials. Trial Lesson is 25 or 50 min, 1-time use per student, 60-day validity. Standard lessons max 50 min. 3-hour advance rescheduling notice preserves credits.
- Payments: Subscription Credits, Aviora Wallet (non-withdrawable in-app credits), PayPal (${live.payment.paypalEmail}) & GCash (${live.payment.gcashNumber}) with QR/proof screenshot upload & admin verification.
- Learning Materials & Virtual Class: HD video/audio, screen sharing, in-class chat, auto-generated voice transcripts (copy/download), written tutor feedback & Lesson Summaries stored in Student Portal (#student-portal), bespoke problem sets & study blueprints.
- Certifications (#student-portal): Students click "+ Request Certificate" for completed coursework, admin reviews & issues downloadable PDF with unique AVI-CERT verification code; public ID verification supported.
- Aviora Buddy (#aviora-buddy): $6 flat rate, 30-min call pairing 2 students (admin pairs & gives access code), Quiz Bee/Math Duel/Whiteboard; partner no-show gives $6 non-withdrawable wallet refund; >=3h cancellation gives wallet credit, <3h forfeits fee.
- Daily Lucky Wheel: 1 free daily spin at midnight for registered students.
- Tutor Application: Requires Resume, Degree Diploma, 3-minute Intro Video + admin review & virtual interview.
- Support: Email ${live.setup.contactEmail}, Hours Mon-Sat 8:00 AM - 8:00 PM PHT, Instagram @${live.setup.instagramHandle}, Inquiry Form at #contact.

Keep answers concise, friendly, student-focused, and well-structured with bullet points where helpful.`;

    const convoHistory = (Array.isArray(history) ? history : [])
      .slice(-6)
      .filter(m => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
      .map(m => `${m.role === 'user' ? 'Student' : 'Assistant'}: ${m.content.slice(0, 500)}`)
      .join('\n');

    const fullPrompt = `${systemContext}\n\nRecent conversation:\n${convoHistory || '(New conversation)'}\n\nStudent Question: ${message}`;

    if (geminiKey && typeof fetch === 'function') {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 8000);
        const resp = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=${encodeURIComponent(geminiKey)}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            contents: [{ parts: [{ text: fullPrompt }] }],
            generationConfig: { temperature: 0.25, maxOutputTokens: 550 }
          })
        });
        clearTimeout(timer);
        if (resp.ok) {
          const data = await resp.json();
          const text = String(data?.candidates?.[0]?.content?.parts?.[0]?.text || '').trim();
          if (text) {
            if (text.includes('[ESCALATE_SUPPORT]')) {
              return buildSupportEscalationReply(live);
            }
            return {
              reply: text,
              topicId: deterministicMatch?.topic?.id || 'ai_assistant',
              knownAnswer: true,
              links: deterministicMatch?.topic?.links || [],
              suggestions: deterministicMatch?.topic?.followUps || STARTER_SUGGESTIONS.slice(0, 3)
            };
          }
        }
      } catch (e) {
        console.warn('Chatbot Gemini fallback to verified knowledge engine:', e.message);
      }
    }

    if (openAiKey && typeof fetch === 'function') {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 8000);
        const resp = await fetch('https://api.openai.com/v1/chat/completions', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${openAiKey}`
          },
          signal: controller.signal,
          body: JSON.stringify({
            model: process.env.OPENAI_CHATBOT_MODEL || 'gpt-4o-mini',
            temperature: 0.2,
            max_tokens: 550,
            messages: [
              { role: 'system', content: systemContext },
              ...((Array.isArray(history) ? history : []).slice(-6)
                .filter(m => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
                .map(m => ({ role: m.role, content: m.content.slice(0, 500) }))),
              { role: 'user', content: message }
            ]
          })
        });
        clearTimeout(timer);
        if (resp.ok) {
          const data = await resp.json();
          const text = String(data?.choices?.[0]?.message?.content || '').trim();
          if (text) {
            if (text.includes('[ESCALATE_SUPPORT]')) {
              return buildSupportEscalationReply(live);
            }
            return {
              reply: text,
              topicId: deterministicMatch?.topic?.id || 'ai_assistant',
              knownAnswer: true,
              links: deterministicMatch?.topic?.links || [],
              suggestions: deterministicMatch?.topic?.followUps || STARTER_SUGGESTIONS.slice(0, 3)
            };
          }
        }
      } catch (e) {
        console.warn('Chatbot OpenAI fallback to verified knowledge engine:', e.message);
      }
    }

    return null;
  }

  // Public bootstrap endpoint: works for both guests and authenticated users
  router.get('/api/public/chatbot/bootstrap', (req, res) => {
    try {
      const live = buildLiveKnowledge();
      res.json({
        success: true,
        assistantName: 'Aviora AI Assistant',
        subtitle: 'Student Guide • Grounded in Live Site Info',
        greeting: `Hi! I'm the **Aviora AI Assistant**. Ask me anything about enrolling, courses, subscriptions, PayPal & GCash payments, login help, certificates, study materials, or Aviora Buddy—no account needed!`,
        suggestions: STARTER_SUGGESTIONS,
        supportEmail: live.setup.contactEmail
      });
    } catch (err) {
      res.status(500).json({ error: 'Failed to initialize Aviora AI Assistant.' });
    }
  });

  // Public AI chat message endpoint: accessible to guests and all signed-in roles
  router.post('/api/public/chatbot/message', async (req, res) => {
    try {
      const rawMessage = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
      const history = Array.isArray(req.body?.history) ? req.body.history : [];

      if (!rawMessage) {
        return res.status(400).json({ error: 'Please enter a question to send to the Aviora AI Assistant.' });
      }
      if (rawMessage.length > 1000) {
        return res.status(400).json({ error: 'Please keep your question under 1,000 characters.' });
      }

      const live = buildLiveKnowledge();
      const norm = normalizeText(rawMessage);

      // 1. Friendly conversational greetings / thanks / capabilities
      const simpleReply = detectGreetingOrThanks(norm);
      if (simpleReply) {
        return res.json({
          success: true,
          reply: simpleReply.reply,
          topicId: simpleReply.type,
          knownAnswer: true,
          links: [],
          suggestions: simpleReply.suggestions
        });
      }

      const topics = buildTopicCatalog();
      const scored = scoreTopics(norm, topics);

      // 2. Check explicit unverified features or personal billing exceptions (never fabricate policies or exceptions)
      if (detectOutOfKnowledgeRequest(norm)) {
        return res.json({
          success: true,
          ...buildSupportEscalationReply(
            live,
            `I don't have verified information supporting that specific request or feature on Aviora Education.`
          )
        });
      }

      // 3. Follow-up resolution using previous conversation history when query is short/contextual
      let bestMatch = scored[0] || null;
      if ((!bestMatch || bestMatch.score < 2.2) && isFollowUpMessage(norm) && history.length > 0) {
        for (let i = history.length - 1; i >= 0; i--) {
          const item = history[i];
          if (item && typeof item.topicId === 'string') {
            const prevTopic = topics.find(t => t.id === item.topicId);
            if (prevTopic) {
              bestMatch = { topic: prevTopic, score: 3.5 };
              break;
            }
          }
          if (item && item.role === 'user' && typeof item.content === 'string') {
            const prevScored = scoreTopics(normalizeText(item.content), topics);
            if (prevScored[0] && prevScored[0].score >= 2.2) {
              bestMatch = prevScored[0];
              break;
            }
          }
        }
      }

      // 4. Optional external AI (Gemini / OpenAI) if configured, strictly grounded in live Aviora data
      const llmReply = await tryOptionalLlmReply({
        message: rawMessage,
        history,
        live,
        deterministicMatch: bestMatch
      });
      if (llmReply) {
        return res.json({ success: true, ...llmReply });
      }

      // 5. Verified Knowledge Engine response or polite escalation fallback
      if (!bestMatch || bestMatch.score < 2.2) {
        return res.json({
          success: true,
          ...buildSupportEscalationReply(live)
        });
      }

      const primary = bestMatch.topic;
      let replyText = primary.buildReply(live, norm);
      let combinedLinks = [...(primary.links || [])];
      let combinedSuggestions = [...(primary.followUps || [])];

      // Synthesize cleanly when the user asks a genuine multi-topic question (e.g. enrollment AND payment)
      const secondary = scored[1];
      if (secondary && secondary.topic.id !== primary.id && secondary.score >= 3.6 && secondary.score >= bestMatch.score * 0.68) {
        replyText += '\n\n---\n\n' + secondary.topic.buildReply(live, norm);
        for (const lnk of secondary.topic.links || []) {
          if (!combinedLinks.some(x => x.href === lnk.href)) combinedLinks.push(lnk);
        }
      }

      return res.json({
        success: true,
        reply: replyText,
        topicId: primary.id,
        knownAnswer: true,
        links: combinedLinks.slice(0, 3),
        suggestions: combinedSuggestions.slice(0, 3)
      });
    } catch (err) {
      console.error('Chatbot message error:', err);
      return res.status(500).json({ error: 'Sorry, I encountered a temporary error answering that. Please try again or contact support.' });
    }
  });

  return router;
};
