/**
 * AVIORA BUDDY - 2-STUDENT CO-LEARNING & INTERACTIVE BATTLE STUDIO
 * Supports 2-student sessions ($6 flat fee per participant)
 * Peer-to-peer duo co-learning mode ($6 flat fee), full game suite, conversational questions, chat, and whiteboard.
 */

const AvioraBuddy = {
  activeSession: null,
  allSessions: [],
  peersList: [],
  currentGame: 'quiz_bee', // 'quiz_bee' | 'math_duel' | 'word_scramble' | 'concept_match' | 'logic_quest' | 'discussion' | 'whiteboard'
  
  // Conversational Questions State (50 Questions)
  selectedQuestionId: 1,
  currentQuestionFilter: 'all',
  discussedQuestionIds: new Set(),
  discussionIndex: 0,
  currentDiscussionFilter: 'all',
  discussedIds: new Set(),
  
  // Game States
  quizIndex: 0,
  quizScores: { student1: 0, student2: 0, streak: 0 },
  mathCurrentIndex: 0,
  mathScores: { student1: 0, student2: 0 },
  scrambleIndex: 0,
  conceptFlipped: [],
  conceptMatched: [],
  whiteboardCtx: null,
  isDrawing: false,
  whiteboardColor: '#C68A28',
  whiteboardSize: 3,

  // Poll intervals
  chatPollTimer: null,
  classTimerInterval: null,
  classSecondsLeft: 30 * 60, // 30-Minute Aviora Buddy Call
  _promptedRateSessions: new Set(),
  _pendingRateModalSessionId: null,

  // Question Banks
  quizBank: [
    {
      question: "What is the derivative of f(x) = 3x³ - 5x² + 7x - 9?",
      options: ["9x² - 10x + 7", "9x³ - 10x² + 7", "6x² - 10x + 7", "3x² - 5x + 7"],
      correct: 0,
      subject: "Calculus",
      explanation: "Using the power rule: d/dx(3x³) = 9x², d/dx(-5x²) = -10x, d/dx(7x) = 7, d/dx(-9) = 0."
    },
    {
      question: "According to Newton's Second Law, if net force on a 4 kg mass is 20 N, what is its acceleration?",
      options: ["2.0 m/s²", "5.0 m/s²", "80 m/s²", "0.2 m/s²"],
      correct: 1,
      subject: "Physics Mechanics",
      explanation: "a = F / m = 20 N / 4 kg = 5.0 m/s²."
    },
    {
      question: "Which organelle is responsible for cellular ATP synthesis via oxidative phosphorylation?",
      options: ["Golgi apparatus", "Ribosome", "Mitochondria", "Endoplasmic reticulum"],
      correct: 2,
      subject: "Biology / Biochemistry",
      explanation: "The mitochondria is the cellular energy powerhouse generating ATP."
    },
    {
      question: "What is the worst-case time complexity of searching in a balanced Binary Search Tree (AVL / Red-Black)?",
      options: ["O(1)", "O(n)", "O(log n)", "O(n log n)"],
      correct: 2,
      subject: "Computer Science",
      explanation: "Because the tree is balanced, tree height is log₂(n), yielding O(log n) operations."
    },
    {
      question: "In economics and statistics, what represents the proportion of variance explained by a regression model?",
      options: ["P-value", "R-squared (R²)", "Standard Deviation", "T-statistic"],
      correct: 1,
      subject: "Statistics",
      explanation: "R² (Coefficient of Determination) measures the proportion of variance in the dependent variable explained by independent variables."
    },
    {
      question: "Which literary device involves attributing human traits or emotions to inanimate objects or nature?",
      options: ["Synecdoche", "Personification", "Metonymy", "Hyperbole"],
      correct: 1,
      subject: "Literature",
      explanation: "Personification endows non-human entities with human attributes."
    }
  ],

  mathDuelBank: [
    { equation: "Solve for x:  3x + 14 = 41", answer: "9", hint: "Subtract 14 then divide by 3" },
    { equation: "Calculate:  16 × 15", answer: "240", hint: "16 × 10 + 16 × 5" },
    { equation: "What is:  √324 + 12", answer: "30", hint: "18 + 12" },
    { equation: "Solve:  2x² = 72  (Positive x)", answer: "6", hint: "x² = 36" },
    { equation: "Evaluate:  log₁₀(10,000)", answer: "4", hint: "10⁴ = 10,000" },
    { equation: "Compute:  45% of 200", answer: "90", hint: "0.45 × 200" }
  ],

  scrambleBank: [
    { scrambled: "H E O T Y P S I H S", answer: "HYPOTHESIS", clue: "A testable scientific explanation or proposition." },
    { scrambled: "E T N M M U M O", answer: "MOMENTUM", clue: "Quantity of motion of a moving body (mass × velocity)." },
    { scrambled: "M H T I R O G L A", answer: "ALGORITHM", clue: "A step-by-step procedure for solving a problem in computing." },
    { scrambled: "V I T A V L E A N C E", answer: "EQUIVALENCE", clue: "The condition of being equal in value, function, or meaning." },
    { scrambled: "S T I O S I M", answer: "MITOSIS", clue: "A type of cell division resulting in two daughter cells." }
  ],

  conceptPairs: [
    { id: 1, text: "F = m · a", matchKey: "newton2" },
    { id: 2, text: "Newton's 2nd Law", matchKey: "newton2" },
    { id: 3, text: "E = m · c²", matchKey: "relativity" },
    { id: 4, text: "Mass-Energy Equivalence", matchKey: "relativity" },
    { id: 5, text: "O(log n)", matchKey: "binarysearch" },
    { id: 6, text: "Binary Search Complexity", matchKey: "binarysearch" },
    { id: 7, text: "Mitochondria", matchKey: "powerhouse" },
    { id: 8, text: "Cell Powerhouse (ATP)", matchKey: "powerhouse" },
    { id: 9, text: "pH < 7", matchKey: "acidic" },
    { id: 10, text: "Acidic Solution", matchKey: "acidic" },
    { id: 11, text: "∫ eˣ dx", matchKey: "expintegral" },
    { id: 12, text: "eˣ + C", matchKey: "expintegral" }
  ],

  // Conversational Questions Bank (50 Questions focused on Lifestyle, Daily Routines & Career)
  discussionBank: [
    {
      id: 1,
      title: "Defining a Rich & Intentional Lifestyle",
      category: "Lifestyle",
      categoryKey: "lifestyle",
      question: "Outside of financial milestones, what does a genuinely fulfilling everyday lifestyle look like to you right now, and which part of that vision feels hardest to protect?",
      guidePoints: [
        "Describe your ideal ordinary Tuesday from morning to evening rather than a rare vacation day.",
        "Compare what society portrays as a 'successful lifestyle' with what actually brings you peace.",
        "Identify one lifestyle shift you could make this month without waiting for a future milestone."
      ]
    },
    {
      id: 2,
      title: "Digital Minimalism & Attention Boundaries",
      category: "Lifestyle",
      categoryKey: "lifestyle",
      question: "How has constant smartphone connectivity reshaped your free time and attention span, and what boundaries actually work to reclaim calm, screen-free hours?",
      guidePoints: [
        "Share which apps drain your time without leaving you feeling refreshed afterward.",
        "Compare practical tactics: grayscale screens, charging outside the bedroom, or app timers.",
        "Discuss how being less reachable online affects real-life friendships."
      ]
    },
    {
      id: 3,
      title: "Hobbies Purely for Joy vs. Hustle Culture",
      category: "Lifestyle",
      categoryKey: "lifestyle",
      question: "In a culture that encourages monetizing every skill into a side hustle, how important is it to keep at least one hobby that you practice purely for enjoyment—even imperfectly?",
      guidePoints: [
        "Name an activity you enjoy purely because no grades, followers, or income depend on it.",
        "Discuss how performance pressure can take the magic out of creative pursuits.",
        "Explore how playful hobbies secretly recharge focus for serious academic and career goals."
      ]
    },
    {
      id: 4,
      title: "Intentional Minimalism vs. Comfort & Collecting",
      category: "Lifestyle",
      categoryKey: "lifestyle",
      question: "Do you feel clearer and lighter owning fewer possessions, or do meaningful objects, books, and keepsakes make your environment feel grounded and personal?",
      guidePoints: [
        "Share the physical clutter or digital clutter that silently adds the most stress to your week.",
        "Contrast minimalist spaces with curated spaces filled with memories.",
        "Discuss one category of spending you rarely regret versus one that loses value fast."
      ]
    },
    {
      id: 5,
      title: "Designing Your Living Space for Calm & Clarity",
      category: "Lifestyle",
      categoryKey: "lifestyle",
      question: "How strongly do lighting, cleanliness, noise, and layout in your home or room influence your daily mood, patience, and willingness to start difficult tasks?",
      guidePoints: [
        "Describe the single detail in your room or study corner that instantly helps you feel settled.",
        "Discuss how sharing space with family or roommates affects personal quiet time.",
        "Identify one 10-minute reset habit that keeps your space welcoming."
      ]
    },
    {
      id: 6,
      title: "How Your Social Circle Shapes Everyday Habits",
      category: "Lifestyle",
      categoryKey: "lifestyle",
      question: "They say we absorb the energy and habits of the people closest to us. How have your friends or family positively shaped your daily lifestyle—and where do you have to set your own course?",
      guidePoints: [
        "Reflect on a healthy lifestyle habit you picked up simply by spending time around someone.",
        "Discuss the awkwardness of outgrowing social routines that no longer fit your values.",
        "Explore what kind of friend you try to be for people around you."
      ]
    },
    {
      id: 7,
      title: "Sleep Hygiene & Respecting Physical Recovery",
      category: "Lifestyle",
      categoryKey: "lifestyle",
      question: "Why is sleep often the very first thing ambitious people sacrifice when life gets busy, and how noticeably do your mood, decisions, and memory change on 8 hours vs. 5 hours?",
      guidePoints: [
        "Identify the late-night habit that most often pushes bedtime past your intention.",
        "Contrast staying up late to 'catch up' with waking up rested and working twice as fast.",
        "Share one change that visibly improves your sleep quality."
      ]
    },
    {
      id: 8,
      title: "Financial Mindset: Delayed Gratification vs. Living Today",
      category: "Lifestyle",
      categoryKey: "lifestyle",
      question: "How do you decide when to save carefully for future freedom versus when to spend on experiences, health, or memories right now?",
      guidePoints: [
        "Discuss where your earliest beliefs about money and spending came from.",
        "Compare impulse convenience purchases with thoughtful investments in experiences.",
        "Share one financial rule of thumb you want to live by as an adult."
      ]
    },
    {
      id: 9,
      title: "Travel Style: Slow Immersion vs. Packed Checklists",
      category: "Lifestyle",
      categoryKey: "lifestyle",
      question: "When you travel or explore a new city, do you prefer packing in every landmark from sunrise to midnight, or staying in one neighborhood to live like a local for a week?",
      guidePoints: [
        "Recall a trip or local day-out that felt genuinely restorative rather than exhausting.",
        "Discuss what visiting unfamiliar cultures teaches us about our own daily assumptions.",
        "Name one destination you want to experience slowly someday and why."
      ]
    },
    {
      id: 10,
      title: "Food, Cooking & Mindful Daily Nourishment",
      category: "Lifestyle",
      categoryKey: "lifestyle",
      question: "How does your relationship with cooking and meals change between calm weeks and stressful deadlines, and how does eating well impact your daily clarity?",
      guidePoints: [
        "Compare cooking a simple homemade meal with relying on quick takeout under pressure.",
        "Discuss how eating around a table without screens changes conversations with loved ones.",
        "Share a go-to nourishing meal or drink that boosts your focus."
      ]
    },
    {
      id: 11,
      title: "Slow Living Inside an Urgent Culture",
      category: "Lifestyle",
      categoryKey: "lifestyle",
      question: "Modern culture celebrates being constantly busy as a badge of importance. How can someone maintain strong ambition while refusing to rush through meals, conversations, and weekends?",
      guidePoints: [
        "Notice when 'being busy' becomes a shield against thinking clearly about priorities.",
        "Share one everyday ritual you deliberately refuse to hurry.",
        "Discuss how slowing down improves the quality of both friendships and creative work."
      ]
    },
    {
      id: 12,
      title: "Movement for Longevity & Mental Reset",
      category: "Lifestyle",
      categoryKey: "lifestyle",
      question: "Beyond grades, sports trophies, or mirror goals, what role does regular physical movement play in stabilizing your stress, sleep, and emotional resilience?",
      guidePoints: [
        "Compare intense workouts you dread with movement you look forward to (walking, cycling, swimming).",
        "Share how a short walk outside changes a frustrating mental block.",
        "Discuss building an active lifestyle that stays sustainable past school years."
      ]
    },
    {
      id: 13,
      title: "Curating Your Media Diet & Mental Inputs",
      category: "Lifestyle",
      categoryKey: "lifestyle",
      question: "Just as food fuels the body, articles, videos, podcasts, and feeds shape our mood and worldview. How intentionally do you curate what enters your mind each week?",
      guidePoints: [
        "Name a book, podcast, or creator that left you noticeably calmer, wiser, or more curious.",
        "Discuss the emotional difference between long-form reading and short algorithmic video clips.",
        "Identify one source of background noise you want to cut down."
      ]
    },
    {
      id: 14,
      title: "Weekends That Actually Restore Energy",
      category: "Lifestyle",
      categoryKey: "lifestyle",
      question: "Have you ever finished a weekend feeling just as tired as Friday night? What separates true psychological rest from passive scrolling or over-scheduling chores?",
      guidePoints: [
        "Distinguish active rest (nature, music, cooking, deep talks) from numbing distractions.",
        "Compare getting chores done Saturday morning versus letting errands drag all weekend.",
        "Design your ideal balanced Saturday and Sunday."
      ]
    },
    {
      id: 15,
      title: "Maintaining Meaningful Friendships Across Busy Seasons",
      category: "Lifestyle",
      categoryKey: "lifestyle",
      question: "As school, work, and schedules grow more demanding, friendships stop happening automatically in hallways. How do you stay genuinely present for people who matter?",
      guidePoints: [
        "Share small low-pressure habits that keep long-distance or busy friendships warm.",
        "Contrast liking social posts with sending a thoughtful voice note or grabbing coffee.",
        "Discuss why showing up during ordinary weeks matters as much as big celebrations."
      ]
    },
    {
      id: 16,
      title: "Sustainable & Mindful Everyday Consumption",
      category: "Lifestyle",
      categoryKey: "lifestyle",
      question: "Between convenience delivery, fast trends, and single-use habits, which realistic daily lifestyle swaps feel both sustainable for the planet and genuinely practical?",
      guidePoints: [
        "Discuss the value of repairing, thrifting, or buying one durable item instead of five cheap ones.",
        "Explore how consuming less mindlessly also saves time and mental bandwidth.",
        "Reflect on a small habit change that turned out easier than expected."
      ]
    },
    {
      id: 17,
      title: "Lifestyle Trade-Offs Worth Making This Season",
      category: "Lifestyle",
      categoryKey: "lifestyle",
      question: "Every season of life requires saying no to good things so you can say yes to great ones. What temporary sacrifice are you willingly making right now for a lifestyle you want later?",
      guidePoints: [
        "Clarify what you refuse to sacrifice (health, family ties, integrity) even during ambitious seasons.",
        "Discuss how knowing your 'season' removes guilt about not doing everything at once.",
        "Share one habit you are protecting fiercely this year."
      ]
    },
    {
      id: 18,
      title: "Winning the First 60 Minutes of Your Morning",
      category: "Daily Routines",
      categoryKey: "routines",
      question: "How differently does your entire day unfold when you start intentionally—hydrating, moving, or getting sunlight—versus checking notifications within thirty seconds of waking?",
      guidePoints: [
        "Walk through your realistic morning timeline on a good weekday.",
        "Identify the biggest morning bottleneck: snoozing, phone scrolling, or rushing out unprepared.",
        "Design a 15-minute minimum morning routine that still works on hectic days."
      ]
    },
    {
      id: 19,
      title: "Deep Focus Blocks vs. Constant Context Switching",
      category: "Daily Routines",
      categoryKey: "routines",
      question: "Checking messages every ten minutes fragments concentration without feeling like a break. How do you structure protected focus blocks for your hardest daily work?",
      guidePoints: [
        "Compare timed focus sprints (Pomodoro / 50-10) with uninterrupted 90-minute deep sessions.",
        "Share your trick for handling sudden distracting thoughts mid-study (like a distraction notepad).",
        "Notice how much earlier you finish work when multitasking stops."
      ]
    },
    {
      id: 20,
      title: "Habit Stacking: Building Routines That Stick",
      category: "Daily Routines",
      categoryKey: "routines",
      question: "Willpower fades when you're tired, yet anchored routines run on autopilot. Which small habit have you anchored onto an existing part of your day so you never forget it?",
      guidePoints: [
        "Try the formula: 'After I [current daily habit], I will [2-minute new habit].'",
        "Discuss why starting absurdly small beats grand 2-hour New Year commitments.",
        "Pick one positive habit you'd like to stack onto breakfast or brushing your teeth."
      ]
    },
    {
      id: 21,
      title: "Evening Shutdown Rituals That Guard Tomorrow",
      category: "Daily Routines",
      categoryKey: "routines",
      question: "Do you have a clear mental cutoff where work and school officially stop for the night, or do unfinished tasks follow you into bed on your phone?",
      guidePoints: [
        "Explore a 5-minute shutdown ritual: closing tabs, tidying your desk, and writing tomorrow's top 3 tasks.",
        "Discuss how guilt-free rest improves sleep far more than half-working until midnight.",
        "Share what helps you mentally shift from 'output mode' into evening calm."
      ]
    },
    {
      id: 22,
      title: "Navigating the Mid-Afternoon Energy Slump",
      category: "Daily Routines",
      categoryKey: "routines",
      question: "Between 2:00 PM and 4:00 PM, many people hit a mental wall. Do you push through with caffeine, switch to lighter admin tasks, stretch, or take a short power nap?",
      guidePoints: [
        "Observe how lunch choices and afternoon hydration affect your concentration.",
        "Discuss matching low-energy hours with routine tasks (organizing files, emails, flashcards).",
        "Share your healthiest reliable way to reset energy mid-day."
      ]
    },
    {
      id: 23,
      title: "Night-Before Planning vs. Morning Improvisation",
      category: "Daily Routines",
      categoryKey: "routines",
      question: "When you sit down at your desk without a plan, decision fatigue steals your best early focus. Do you prefer mapping your Top 3 priorities the night before or with morning coffee?",
      guidePoints: [
        "Discuss why a shortlist of 3 key outcomes beats a stressful 25-item to-do list.",
        "Compare paper planners, calendar time-blocking, and minimalist digital notes.",
        "Share how you handle unexpected interruptions without throwing away the whole day."
      ]
    },
    {
      id: 24,
      title: "Notification Hygiene & Scheduled Check-Ins",
      category: "Daily Routines",
      categoryKey: "routines",
      question: "Leaving every chat badge and alert turned on turns your schedule over to everyone else's urgency. What notification rules keep you responsive without derailing deep work?",
      guidePoints: [
        "Identify which notifications truly need instant sound versus batching twice or three times daily.",
        "Discuss using Do Not Disturb or Focus modes during study and class blocks.",
        "Notice how calmer your nervous system feels when alerts aren't buzzing constantly."
      ]
    },
    {
      id: 25,
      title: "Daily Journaling, Reflection & Mental Decluttering",
      category: "Daily Routines",
      categoryKey: "routines",
      question: "Writing even three sentences a day can untangle hidden stress and show patterns over months. Have you ever kept a reflection log, habit tracker, or gratitude note—and what stuck?",
      guidePoints: [
        "Compare structured prompts (one win, one lesson, one priority) with free-form writing.",
        "Discuss why people quit journaling (making it too long or treating it like perfectionism).",
        "Explore how tracking moods alongside sleep reveals clear cause and effect."
      ]
    },
    {
      id: 26,
      title: "Resetting After a Chaotic or Off-Track Day",
      category: "Daily Routines",
      categoryKey: "routines",
      question: "Everybody sleeps late, misses workouts, or falls into distraction traps occasionally. What separates a single off-day from an entire lost week?",
      guidePoints: [
        "Discuss the 'never miss twice' rule for staying consistent without self-criticism.",
        "Share how to salvage the remaining afternoon after a sluggish morning instead of writing off the whole day.",
        "Reflect on why harsh guilt rarely helps rebuild momentum."
      ]
    },
    {
      id: 27,
      title: "Friction Engineering: Making Good Habits Effortless",
      category: "Daily Routines",
      categoryKey: "routines",
      question: "How much of daily discipline is actually environment design—laying out gym clothes, prepping water, and putting distracting devices in another room?",
      guidePoints: [
        "Identify one positive routine you can trigger in under 20 seconds by prepping ahead.",
        "Identify one unhelpful habit you can slow down by adding 20 seconds of friction.",
        "Share a clever environment tweak that dramatically improved your consistency."
      ]
    },
    {
      id: 28,
      title: "Restorative Micro-Breaks Between Tasks",
      category: "Daily Routines",
      categoryKey: "routines",
      question: "Scrolling social feeds during a 10-minute study break often leaves your eyes and mind more fatigued. What short breaks genuinely refresh your focus for round two?",
      guidePoints: [
        "Compare stretching, drinking tea, stepping on a balcony, or petting a pet vs. phone breaks.",
        "Discuss taking real breaks before burnout forces one.",
        "Share your favorite 5-minute reset between lessons or deep work."
      ]
    },
    {
      id: 29,
      title: "Respecting Your Chronotype: Early Bird vs. Night Owl",
      category: "Daily Routines",
      categoryKey: "routines",
      question: "When during the 24-hour clock does your brain feel sharpest for creative or analytical thinking, and how well does your daily schedule align with your natural rhythm?",
      guidePoints: [
        "Contrast forcing a 5:00 AM routine as a night owl vs. optimizing peak biological windows.",
        "Discuss practical constraints like early classes or fixed team standups.",
        "Identify the 2-hour daily window you should protect for your hardest task."
      ]
    },
    {
      id: 30,
      title: "Fitting Consistent Exercise Into Busy Weekdays",
      category: "Daily Routines",
      categoryKey: "routines",
      question: "Waiting for an empty 90-minute gap often means skipping exercise for weeks. How do busy students and professionals reliably fit movement into realistic weekday schedules?",
      guidePoints: [
        "Compare morning workouts before schedules derail vs. afternoon transitions between school and evening.",
        "Discuss why a 20-minute routine done consistently beats a rare 2-hour session.",
        "Share how putting workouts on a calendar changes follow-through."
      ]
    },
    {
      id: 31,
      title: "Low-Stress Meal & Hydration Routines on Workdays",
      category: "Daily Routines",
      categoryKey: "routines",
      question: "Deciding what to eat three times a day when tired eats up time and energy. Do you batch-prep ingredients, rotate five easy favorite meals, or improvise daily?",
      guidePoints: [
        "Share a fast 10-minute meal or snack routine that keeps your brain steady without sugar crashes.",
        "Discuss simple hydration triggers (like finishing one glass before coffee).",
        "Explore how removing daily lunch decision fatigue preserves willpower."
      ]
    },
    {
      id: 32,
      title: "Sunday Weekly Resets for a Calm Monday",
      category: "Daily Routines",
      categoryKey: "routines",
      question: "What 45-minute weekly reset on Sunday afternoon—reviewing deadlines, clearing inbox clutter, choosing outfits, or tidying your bag—makes Monday morning feel effortless?",
      guidePoints: [
        "Compare a structured weekly review against Sunday-night dread.",
        "Identify the recurring weekly chaos point you could eliminate with 15 minutes on Sunday.",
        "Share one Sunday habit you genuinely look forward to."
      ]
    },
    {
      id: 33,
      title: "Breaking Through Routine Procrastination",
      category: "Daily Routines",
      categoryKey: "routines",
      question: "Procrastination is rarely laziness—it's usually avoiding uncomfortable emotions like overwhelm, boredom, or fear of doing badly. How do you trick yourself into taking the very first step?",
      guidePoints: [
        "Discuss the 5-minute rule: commit to working on a dreaded task for just five minutes.",
        "Share how breaking vague tasks ('study chapter') into tiny physical actions ('solve 3 problems') unlocks action.",
        "Identify which task you tend to put off most in your daily routine."
      ]
    },
    {
      id: 34,
      title: "Balancing Helpful Structure with Spontaneity",
      category: "Daily Routines",
      categoryKey: "routines",
      question: "A great daily routine creates freedom and peace, while an overly rigid schedule turns life into a checklist. How do you know when your routine needs tweaking—or an unexpected day off?",
      guidePoints: [
        "Distinguish comforting structure that lowers anxiety from rigid perfectionism.",
        "Discuss adjusting routines gracefully between exam seasons and calmer weeks.",
        "Share how you leave room for spontaneous dinners, walks, or creative inspiration."
      ]
    },
    {
      id: 35,
      title: "Purpose, Craftsmanship & Practical Career Stability",
      category: "Career",
      categoryKey: "career",
      question: "When weighing future career paths, how do you balance chasing deep personal passion with choosing stable skills that give you freedom, income security, and options?",
      guidePoints: [
        "Explore Cal Newport's idea that passion often grows out of becoming genuinely good at a rare, valuable skill.",
        "Compare 'follow your bliss' with 'solve real problems for real people while mastering your craft.'",
        "Discuss what financial stability unlocks outside of work."
      ]
    },
    {
      id: 36,
      title: "Envisioning an Ordinary Workday Five Years Ahead",
      category: "Career",
      categoryKey: "career",
      question: "Instead of only thinking about prestigious job titles, imagine what you want to actually be doing from 9 AM to 5 PM five years from now—collaborating, coding, creating, teaching, or leading?",
      guidePoints: [
        "Examine the mismatch between how a glamorous job sounds and what the daily workflow actually feels like.",
        "Identify which work environments energize you (quiet solo craft, fast labs, outdoors, client-facing teams).",
        "Share one career curiosity you'd love to shadow for a week."
      ]
    },
    {
      id: 37,
      title: "Deep Specialist vs. Versatile Generalist",
      category: "Career",
      categoryKey: "career",
      question: "Is your career better served by mastering one narrow technical niche deeply, or combining two or three distinct domains—like engineering plus communication, design, or healthcare?",
      guidePoints: [
        "Discuss the strength of 'skill stacking': combining solid proficiency across unexpected fields.",
        "Compare early-career exploration with mid-career focus.",
        "Name two different skills you have or are learning that complement each other well."
      ]
    },
    {
      id: 38,
      title: "Entrepreneurship & Autonomy vs. Established Teams",
      category: "Career",
      categoryKey: "career",
      question: "Does the idea of building your own business, freelance practice, or product excite you—or do you prefer thriving inside an established organization with scale, mentorship, and shared resources?",
      guidePoints: [
        "Weigh entrepreneurial autonomy and risk against team camaraderie, benefits, and big-mission scale.",
        "Discuss whether working inside strong companies first teaches crucial skills before launching out.",
        "Evaluate your personal comfort level with financial uncertainty."
      ]
    },
    {
      id: 39,
      title: "Finding Mentors Who Stretch Your Ambition",
      category: "Career",
      categoryKey: "career",
      question: "Great mentors rarely appear from cold mass emails—they notice curiosity, reliability, and genuine follow-through. What qualities make someone worth learning from in your future field?",
      guidePoints: [
        "Describe a mentor, coach, or senior peer who widened what you believed possible.",
        "Discuss simple ways students can stand out respectfully when asking someone experienced for advice.",
        "Reflect on how peer accountability partners complement older mentors."
      ]
    },
    {
      id: 40,
      title: "Proof of Work: Building Portfolios Beyond Transcripts",
      category: "Career",
      categoryKey: "career",
      question: "In modern hiring, a transcript opens doors, but tangible work—research notes, shipped apps, essays, designs, or real results—proves what you can actually do. What project would best showcase your strengths?",
      guidePoints: [
        "Compare listing skills on a resume versus demonstrating them through a concrete case study.",
        "Brainstorm a small weekend or semester project someone in your dream role could build right now.",
        "Discuss why documenting your process publicly helps attract opportunities."
      ]
    },
    {
      id: 41,
      title: "Handling Tough Feedback Without Taking It Personally",
      category: "Career",
      categoryKey: "career",
      question: "Early in school or any job, sharp feedback on an essay, design, or presentation can sting. How do you train yourself to extract useful lessons from critique without losing confidence?",
      guidePoints: [
        "Separate your identity and self-worth from the draft or work-in-progress being critiqued.",
        "Notice the difference between constructive tough standards and unhelpful negativity.",
        "Share a piece of critical feedback that initially hurt but ultimately leveled you up."
      ]
    },
    {
      id: 42,
      title: "Authentic Professional Relationships Over Fake Networking",
      category: "Career",
      categoryKey: "career",
      question: "Many people dread 'networking' because collecting contacts purely for favors feels transactional. How do you build sincere, generous professional friendships over years?",
      guidePoints: [
        "Shift from 'what can this person do for me?' to 'what genuine insight, curiosity, or help can I share?'",
        "Discuss staying in touch with classmates and collaborators before you ever need a job referral.",
        "Reflect on an authentic connection that sparked an unexpected opportunity."
      ]
    },
    {
      id: 43,
      title: "Future-Proofing Your Career in an AI-Shaped Economy",
      category: "Career",
      categoryKey: "career",
      question: "As AI automates routine coding, drafting, and data summaries, which deeply human capabilities—judgment, empathy, taste, physical craft, and problem framing—become your strongest career edge?",
      guidePoints: [
        "Discuss how treating AI as an amplifier rather than a crutch changes your daily edge.",
        "Examine fields where trust, accountability, and human relationship remain irreplaceable.",
        "Name one foundational skill you're prioritizing to stay adaptable over the next decade."
      ]
    },
    {
      id: 44,
      title: "What Matters Most in a Role Beyond Compensation",
      category: "Career",
      categoryKey: "career",
      question: "Suppose two job offers pay comfortably enough to cover your needs. What non-salary factors—manager quality, flexible schedule, commute, growth speed, or ethical mission—tip the scale for you?",
      guidePoints: [
        "Rank autonomy, learning velocity, supportive teammates, and schedule flexibility.",
        "Discuss how toxic leadership quickly cancels out a prestigious company logo.",
        "Consider which factors matter most at age 22 versus age 35."
      ]
    },
    {
      id: 45,
      title: "High Career Ambition Without Chronic Burnout",
      category: "Career",
      categoryKey: "career",
      question: "How do driven people distinguish intense, purposeful sprints toward big milestones from unsustainable overwork that erodes health, relationships, and long-term creativity?",
      guidePoints: [
        "Recognize early personal warning signs of burnout before hitting empty.",
        "Compare steady marathon consistency with boom-and-bust crunch cycles.",
        "Discuss how clear personal priorities keep career ambition in a healthy lane."
      ]
    },
    {
      id: 46,
      title: "Knowing When to Persist vs. When to Pivot Careers",
      category: "Career",
      categoryKey: "career",
      question: "Every rewarding path hits steep learning valleys where things feel hard. How do you tell the difference between temporary beginner struggle worth pushing through and the wrong career fit?",
      guidePoints: [
        "Ask: 'Do I envy the people five steps ahead of me in this field, or does their day-to-day look miserable?'",
        "Normalize smart career pivots: why skills learned in an earlier field rarely go to waste.",
        "Reflect on a moment changing direction turned out to be the best call."
      ]
    },
    {
      id: 47,
      title: "Leadership Style: Empowering People vs. Driving Results",
      category: "Career",
      categoryKey: "career",
      question: "When you're leading a group project, club, or future team, do you naturally lean toward caring for team morale or pushing hard toward ambitious standards—and how do great leaders merge both?",
      guidePoints: [
        "Describe the best team leader, captain, or manager you have personally worked under.",
        "Discuss how clear expectations actually reduce team anxiety rather than creating it.",
        "Explore what leadership habit you're actively working to improve."
      ]
    },
    {
      id: 48,
      title: "Navigating Competitive Internships & First Interviews",
      category: "Career",
      categoryKey: "career",
      question: "When hundreds of qualified candidates hold similar grades for an internship or graduate role, what storytelling, preparation, and thoughtful questions set someone memorably apart?",
      guidePoints: [
        "Practice turning one challenge you solved into a crisp 60-second story (situation, action, measurable result).",
        "Discuss smart questions candidates can ask interviewers to test mutual fit.",
        "Share how practicing mock conversations lowers interview nerves."
      ]
    },
    {
      id: 49,
      title: "Working Through Imposter Syndrome in New Rooms",
      category: "Career",
      categoryKey: "career",
      question: "Almost everyone feels out of place the first week in an elite lab, company, or advanced seminar. How can curiosity replace fear when you feel like everyone else knows more?",
      guidePoints: [
        "Reframe 'I don't belong here' into 'I'm here specifically because I'm ready to grow fast.'",
        "Discuss asking honest clarifying questions early rather than pretending to understand.",
        "Notice how often experienced leaders admit they are still figuring things out."
      ]
    },
    {
      id: 50,
      title: "Designing a Career That Serves Your Whole Life",
      category: "Career",
      categoryKey: "career",
      question: "If work sits inside your life rather than swallowing your entire identity, what non-negotiables—time with family, creative freedom, location, or community impact—must your career path make room for?",
      guidePoints: [
        "Align the three pillars: your daily routines today, your lifestyle values, and your long-term career.",
        "Discuss defining success on your own scorecard rather than comparing timelines on social feeds.",
        "Share one bold yet realistic step toward that career vision over the next 6 months."
      ]
    }
  ],

  isAuthenticatedUser() {
    const token = (typeof Storage !== 'undefined' && Storage.getToken) ? Storage.getToken() : null;
    const user = (typeof Auth !== 'undefined') ? Auth.currentUser : null;
    return Boolean(token && user);
  },

  redirectGuestJoinAttempt() {
    this.closeModal('modal-join-buddy-code');
    const joinInp = document.getElementById('input-buddy-join-code');
    if (joinInp) {
      joinInp.value = '';
      joinInp.disabled = true;
    }
    if (typeof showToast === 'function') {
      showToast('Please log in to your account before entering an Aviora Buddy join code.', 'info');
    }
    window.location.hash = '#login';
  },

  async init() {
    this.setupEventListeners();
    await this.loadBuddyHub();
  },

  setupEventListeners() {
    // Whiteboard canvas setup
    const canvas = document.getElementById('buddy-whiteboard-canvas');
    if (canvas && !canvas.dataset.bound) {
      canvas.dataset.bound = 'true';
      this.whiteboardCtx = canvas.getContext('2d');
      this.initWhiteboard(canvas);
    }

    // Modal click outside
    ['modal-create-buddy-peer', 'modal-join-buddy-code', 'modal-rate-buddy-partner'].forEach(id => {
      const el = document.getElementById(id);
      if (el && !el.dataset.bound) {
        el.dataset.bound = 'true';
        el.addEventListener('click', (e) => {
          if (e.target === el) el.classList.remove('active');
        });
      }
    });

    // Strict guest code-entry guard on join code input
    const joinCodeInp = document.getElementById('input-buddy-join-code');
    if (joinCodeInp && !joinCodeInp.dataset.bound) {
      joinCodeInp.dataset.bound = 'true';
      const guardInput = (e) => {
        if (!this.isAuthenticatedUser()) {
          e.preventDefault();
          joinCodeInp.blur();
          this.redirectGuestJoinAttempt();
        }
      };
      joinCodeInp.addEventListener('focus', guardInput);
      joinCodeInp.addEventListener('input', guardInput);
    }
  },

  async loadBuddyHub() {
    try {
      const token = Storage.getToken();
      if (!token) {
        this.renderGuestHub();
        return;
      }

      const res = await fetch('/api/buddy/sessions', {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      const data = await res.json();
      
      if (!res.ok) {
        throw new Error(data.error || 'Failed to load buddy hub');
      }

      this.allSessions = data.sessions || [];
      this.peersList = data.peers || [];

      this.renderHub(data);

      // Deep-link from notification (#aviora-buddy?session=... or #aviora-buddy?rateSession=...)
      if (await this.handleNotificationLink()) {
        return;
      }

      // Display first active scheduled session, or unrated completed session, or show pending admin setup state
      const activeSession = this.allSessions.find(s => s.status === 'active');
      const unratedCompleted = this.allSessions.find(s => s.status === 'completed' && s.student2_id && !s.my_rating);
      const anyCompleted = this.allSessions.find(s => s.status === 'completed');
      if (activeSession) {
        await this.selectSession(activeSession.id);
      } else if (unratedCompleted) {
        await this.selectSession(unratedCompleted.id);
      } else if (anyCompleted) {
        await this.selectSession(anyCompleted.id);
      } else if (this.allSessions.length > 0) {
        this.renderPendingAdminSetup(this.allSessions[0]);
      } else {
        this.renderSandboxDemo();
      }
    } catch (err) {
      console.warn('Aviora Buddy load error:', err);
      this.renderGuestHub();
    }
  },

  renderGuestHub() {
    this.closeModal('modal-join-buddy-code');
    this.closeModal('modal-create-buddy-peer');
    const joinInp = document.getElementById('input-buddy-join-code');
    if (joinInp) {
      joinInp.value = '';
      joinInp.disabled = true;
    }

    const listContainer = document.getElementById('buddy-my-sessions-list');
    if (listContainer) {
      listContainer.innerHTML = `
        <div class="buddy-empty-state" style="padding: 2.5rem; text-align: center; border-radius: 14px; border: 1.5px dashed rgba(198, 138, 40, 0.35);">
          <div style="font-size: 2rem; margin-bottom: 0.5rem;">👥</div>
          <h4 style="font-family: var(--font-heading); font-size: 1.15rem; color: var(--charcoal-900); margin-bottom: 0.35rem;">Experience Aviora Buddy for $6</h4>
          <p style="color: var(--text-secondary); font-size: 0.88rem; max-width: 480px; margin: 0 auto 1.25rem;">
            Join two students in a single classroom for interactive quiz bees, math duels, conversational discussion questions, and live co-learning. Coordinated and scheduled by our administrator at a flat $6 rate!
          </p>
          <a href="#login" class="btn btn-primary btn-sm" style="font-weight: 700;">Sign In to Aviora Buddy ($6)</a>
        </div>
      `;
    }
    // Render interactive demo sandbox so guests can test the games right away
    this.renderSandboxDemo();
  },

  renderHub(data) {
    const joinInp = document.getElementById('input-buddy-join-code');
    if (joinInp && this.isAuthenticatedUser()) {
      joinInp.disabled = false;
    }

    const listContainer = document.getElementById('buddy-my-sessions-list');
    if (!listContainer) return;

    if (!data.sessions || data.sessions.length === 0) {
      listContainer.innerHTML = `
        <div class="buddy-empty-state" style="padding: 2.5rem; text-align: center; border-radius: 14px; border: 1.5px dashed rgba(198, 138, 40, 0.35);">
          <div style="font-size: 2rem; margin-bottom: 0.5rem;">⚡</div>
          <h4 style="font-family: var(--font-heading); font-size: 1.2rem; color: var(--charcoal-900); margin-bottom: 0.35rem;">No Active Buddy Sessions Yet</h4>
          <p style="color: var(--text-secondary); font-size: 0.88rem; max-width: 480px; margin: 0 auto 1.25rem;">
            Ready to learn and compete with a buddy for $6? Set up a session with a faculty educator or launch a peer study battle below!
          </p>
          <div style="display: flex; gap: 0.75rem; justify-content: center; flex-wrap: wrap;">
            <button class="btn btn-primary btn-sm" onclick="AvioraBuddy.openPeerModal()">⚡ Book Aviora Buddy Session ($6)</button>
          </div>
        </div>
      `;
      this.renderSandboxDemo();
      return;
    }

    listContainer.innerHTML = data.sessions.map(s => {
      const isCancelled = s.status === 'cancelled';
      const isCompleted = s.status === 'completed';
      const isPending = s.status === 'pending';
      const hasSlot2 = !!s.student2_name;
      const isSelected = this.activeSession && this.activeSession.id === s.id;
      const currentUserId = Auth.currentUser ? Auth.currentUser.id : null;
      const isEnrolled = currentUserId && (s.student1_id === currentUserId || s.student2_id === currentUserId);
      const canRateNow = isCompleted && isEnrolled && s.student2_id && !s.my_rating;

      return `
        <div class="buddy-card ${isSelected ? 'active' : ''}">
          <div style="display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 0.75rem; flex-wrap: wrap; gap: 0.4rem;">
            <div style="display: flex; align-items: center; gap: 0.4rem; flex-wrap: wrap;">
              ${isCancelled 
                ? '<span class="badge" style="background: rgba(239, 68, 68, 0.15); color: #EF4444; border: 1px solid rgba(239, 68, 68, 0.35); font-size: 0.7rem; font-weight: 800; padding: 0.2rem 0.55rem; border-radius: 999px;">✕ Cancelled</span>'
                : (isCompleted
                    ? '<span class="badge" style="background: rgba(16, 185, 129, 0.16); color: #059669; border: 1px solid rgba(16, 185, 129, 0.4); font-size: 0.7rem; font-weight: 800; padding: 0.2rem 0.55rem; border-radius: 999px;">✓ Completed</span>'
                    : (isPending 
                        ? '<span class="badge" style="background: rgba(198, 138, 40, 0.15); color: var(--gold-800); border: 1px solid rgba(198, 138, 40, 0.4); font-size: 0.7rem; font-weight: 800; padding: 0.2rem 0.55rem; border-radius: 999px;">⏳ Pending Admin Setup</span>'
                        : '<span class="badge-gold" style="font-size: 0.7rem; font-weight: 800;">✓ Confirmed &amp; Scheduled</span>'))
              }
              <span style="font-size: 0.68rem; font-weight: 800; background: rgba(198, 138, 40, 0.15); color: var(--gold-800); border: 1px solid rgba(198, 138, 40, 0.35); padding: 0.15rem 0.45rem; border-radius: 4px;">⏱️ 30m Call</span>
            </div>
            <span style="font-family: monospace; font-size: 0.76rem; background: rgba(0,0,0,0.06); padding: 0.2rem 0.5rem; border-radius: 4px; font-weight: 700;">
              Code: ${this.escapeHtml(s.session_code)}
            </span>
          </div>

          <h4 style="font-family: var(--font-heading); font-size: 1.15rem; font-weight: 800; color: var(--charcoal-900); margin-bottom: 0.35rem;">
            ${this.escapeHtml(s.subject)}
          </h4>
          <p style="color: var(--text-secondary); font-size: 0.82rem; margin-bottom: 0.75rem; line-height: 1.45;">
            ${this.escapeHtml(s.topic || 'Quiz Bee, Speed Equations & Conversational Questions')}
          </p>

          ${isCancelled ? `
            <div style="background: rgba(239, 68, 68, 0.06); border-left: 3px solid #EF4444; border-radius: 6px; padding: 0.75rem 0.9rem; font-size: 0.78rem; color: #991B1B; margin-bottom: 0.85rem; line-height: 1.5;">
              <strong>Session Cancelled:</strong> ${this.escapeHtml(s.cancellation_reason || 'This session has been cancelled.')}
            </div>
          ` : (isPending ? `
            <div style="background: rgba(198, 138, 40, 0.08); border-left: 3px solid var(--gold-600); border-radius: 6px; padding: 0.75rem 0.9rem; font-size: 0.78rem; color: var(--charcoal-800); margin-bottom: 0.85rem; line-height: 1.5;">
              <strong>Awaiting Admin Setup:</strong> Once the admin has set up the students in Aviora Buddy, a date and time for the 30-minute session will be provided, along with a code to be used for accessing the Aviora Buddy class.
            </div>
          ` : `
            <div style="background: rgba(16, 185, 129, 0.06); border-left: 3px solid #10B981; border-radius: 6px; padding: 0.75rem 0.9rem; font-size: 0.78rem; color: #065F46; margin-bottom: 0.85rem; line-height: 1.5;">
              <div style="font-weight: 800; color: #065F46; margin-bottom: 0.2rem;">${isCompleted ? '✓ Session Completed (30-Min Call)' : '✓ Admin Setup Confirmed (30-Min Call)'}</div>
              <div><strong>Confirmed Date &amp; Time:</strong> ${this.escapeHtml(s.scheduled_date)} (${this.escapeHtml(s.scheduled_time)})</div>
              <div style="font-family: monospace; font-size: 0.85rem; font-weight: 800; color: var(--gold-800); margin-top: 0.3rem;">
                Class Access Code: ${this.escapeHtml(s.session_code)}
              </div>
              ${(s.my_rating || s.partner_rating) ? `
                <div style="margin-top: 0.45rem; padding-top: 0.45rem; border-top: 1px dashed rgba(16, 185, 129, 0.35); display: flex; flex-direction: column; gap: 0.2rem;">
                  ${s.my_rating ? `<div style="color: #065F46;"><strong>Your Rating Given:</strong> ${'★'.repeat(s.my_rating.rating)}${'☆'.repeat(5 - s.my_rating.rating)} (${s.my_rating.rating}/5)</div>` : ''}
                  ${s.partner_rating ? `<div style="color: var(--gold-800);"><strong>Rating Received from ${this.escapeHtml(s.partner_rating.reviewer_name)}:</strong> ${'★'.repeat(s.partner_rating.rating)}${'☆'.repeat(5 - s.partner_rating.rating)} (${s.partner_rating.rating}/5)</div>` : ''}
                </div>
              ` : ''}
            </div>
          `)}

          <div style="display: flex; align-items: center; justify-content: space-between; padding: 0.75rem 0; border-top: 1px dashed var(--border-light); border-bottom: 1px dashed var(--border-light); margin-bottom: 1rem;">
            <div style="display: flex; align-items: center; gap: 0.5rem;">
              <div style="display: flex; align-items: center;">
                <img src="${s.student1_avatar || '/assets/favicon.png'}" style="width: 32px; height: 32px; border-radius: 50%; object-fit: cover; border: 2px solid var(--gold-400);" title="${this.escapeHtml(s.student1_name || 'Student 1')}" />
                <img src="${s.student2_avatar || '/assets/favicon.png'}" style="width: 32px; height: 32px; border-radius: 50%; object-fit: cover; border: 2px solid ${hasSlot2 ? '#10B981' : 'rgba(0,0,0,0.2)'}; margin-left: -10px;" title="${this.escapeHtml(s.student2_name || 'Awaiting Partner')}" />
              </div>
              <div style="font-size: 0.78rem;">
                <div style="font-weight: 700; color: var(--charcoal-900);">${this.escapeHtml(s.student1_name || 'Student 1')} &amp; ${this.escapeHtml(s.student2_name || 'Open Slot')}</div>
                <div style="color: var(--text-secondary); font-size: 0.72rem;">2-Student 30-Min Co-Learning</div>
              </div>
            </div>
            <div style="text-align: right;">
              <span style="font-size: 1.1rem; font-weight: 900; color: var(--gold-700); font-family: var(--font-heading);">$6.00</span>
              <div style="font-size: 0.7rem; color: var(--text-secondary);">flat duo rate</div>
            </div>
          </div>

          <div style="display: flex; gap: 0.65rem; align-items: center; flex-wrap: wrap;">
            ${isCancelled ? `
              <button class="btn btn-secondary btn-sm" disabled style="flex: 1; opacity: 0.7; cursor: not-allowed; font-size: 0.8rem; justify-content: center;">
                ✕ Session Cancelled
              </button>
            ` : (isCompleted ? `
              <button class="btn btn-outline-gold btn-sm" onclick="AvioraBuddy.selectSession(${s.id})" style="flex: 1; font-weight: 700; font-size: 0.8rem; justify-content: center;">
                📋 View Completed Session
              </button>
              ${canRateNow ? `
                <button type="button" class="btn btn-primary btn-sm" onclick="AvioraBuddy.openPartnerRatingModal(${s.id})" style="font-weight: 800; font-size: 0.8rem;">
                  ⭐ Rate Your Buddy
                </button>
              ` : ''}
            ` : (isPending ? `
              <button class="btn btn-secondary btn-sm" disabled style="flex: 1; opacity: 0.75; cursor: not-allowed; font-size: 0.8rem; justify-content: center;">
                ⏳ Awaiting Admin Setup
              </button>
              <button type="button" class="btn btn-outline-danger btn-sm" onclick="AvioraBuddy.promptCancelSession(${s.id}, '${this.escapeHtml(s.scheduled_date)}', '${this.escapeHtml(s.scheduled_time)}')" title="Cancel Session" style="padding: 0.35rem 0.65rem; font-size: 0.78rem; border-color: rgba(239, 68, 68, 0.4); color: #EF4444; font-weight: 700;">
                Cancel
              </button>
            ` : `
              <button class="btn btn-primary btn-sm" onclick="AvioraBuddy.selectSession(${s.id})" style="flex: 1; font-weight: 700; font-size: 0.8rem; justify-content: center;">
                🎮 Access 30-Min Class
              </button>
              <button type="button" class="btn btn-outline-danger btn-sm" onclick="AvioraBuddy.promptCancelSession(${s.id}, '${this.escapeHtml(s.scheduled_date)}', '${this.escapeHtml(s.scheduled_time)}')" title="Cancel Session" style="padding: 0.35rem 0.65rem; font-size: 0.78rem; border-color: rgba(239, 68, 68, 0.4); color: #EF4444; font-weight: 700;">
                Cancel
              </button>
            `))}
            <button class="btn btn-outline-gold btn-sm" onclick="navigator.clipboard.writeText('${this.escapeHtml(s.session_code)}'); showToast('Buddy code ${this.escapeHtml(s.session_code)} copied to clipboard!', 'success');" title="Copy Specific Admin Code" style="padding: 0.35rem 0.6rem;">
              📋 Copy Code
            </button>
          </div>
        </div>
      `;
    }).join('');
  },

  async selectSession(sessionId) {
    try {
      const token = Storage.getToken();
      const res = await fetch(`/api/buddy/session/${sessionId}`, {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);

      this.activeSession = data.session;

      // If pending admin setup, display awaiting setup card instead of active game duel
      if (data.session.status === 'pending' || data.is_pending_setup) {
        this.renderPendingAdminSetup(data.session);
        return;
      }

      this.renderArena(data.session, data.messages || []);
      
      // Start chat polling
      this.startChatPoll(sessionId);

      const arena = document.getElementById('buddy-arena-section');
      if (arena) {
        arena.scrollIntoView({ behavior: 'instant', block: 'start' });
      }
    } catch (e) {
      console.warn('Select session error:', e);
      showToast(e.message || 'Could not load session details.', 'error');
    }
  },

  renderPendingAdminSetup(session) {
    const pendingContainer = document.getElementById('buddy-arena-pending-content');
    const activeContainer = document.getElementById('buddy-arena-active-content');
    const arenaSection = document.getElementById('buddy-arena-section');
    if (arenaSection) arenaSection.style.display = 'block';
    if (activeContainer) activeContainer.style.display = 'none';
    if (!pendingContainer) return;

    pendingContainer.style.display = 'block';
    pendingContainer.innerHTML = `
      <div style="padding: 2.75rem 2rem; text-align: center; color: #FFFFFF; background: linear-gradient(135deg, #18181B 0%, #27272A 100%); border-radius: 16px; border: 1.5px solid rgba(198, 138, 40, 0.4); box-shadow: var(--shadow-md);">
        <div style="display: inline-flex; align-items: center; gap: 0.5rem; background: rgba(198, 138, 40, 0.18); border: 1px solid rgba(198, 138, 40, 0.45); color: #F59E0B; padding: 0.35rem 0.95rem; border-radius: 999px; font-size: 0.78rem; font-weight: 800; text-transform: uppercase; letter-spacing: 0.05em; margin-bottom: 1.25rem;">
          ⏳ Awaiting Admin Setup
        </div>
        
        <h2 style="font-family: var(--font-heading); font-size: 1.75rem; font-weight: 900; color: #FAF7F2; margin-bottom: 0.5rem;">
          ${this.escapeHtml(session.subject)}
        </h2>
        <div style="font-size: 0.9rem; color: #D1D5DB; margin-bottom: 1.5rem;">
          ${this.escapeHtml(session.topic || 'Peer Study, Quiz Bee Duel & Conversational Questions')}
        </div>

        <div style="max-width: 620px; margin: 0 auto 1.75rem; background: rgba(0, 0, 0, 0.35); border: 1px solid rgba(255, 255, 255, 0.1); border-radius: 12px; padding: 1.25rem 1.5rem; text-align: left; line-height: 1.6;">
          <div style="display: flex; align-items: flex-start; gap: 0.75rem; margin-bottom: 0.85rem;">
            <span style="font-size: 1.25rem;">ℹ️</span>
            <div style="font-size: 0.88rem; color: #F3F4F6;">
              Once the admin has set up the students in Aviora Buddy, a date and time for the session will be provided, along with a code to be used for accessing the Aviora Buddy class.
            </div>
          </div>

        </div>

        <div style="display: flex; justify-content: center; gap: 1.5rem; flex-wrap: wrap; margin-bottom: 1.75rem;">
          <div style="text-align: left; background: rgba(255, 255, 255, 0.05); padding: 0.85rem 1.25rem; border-radius: 10px; min-width: 190px;">
            <div style="font-size: 0.72rem; color: #9CA3AF; text-transform: uppercase; font-weight: 700;">Student 1</div>
            <div style="font-size: 0.92rem; font-weight: 700; color: #FFFFFF; margin-top: 0.15rem;">${this.escapeHtml(session.student1_name || 'Enrolled Student')}</div>
          </div>
          <div style="text-align: left; background: rgba(255, 255, 255, 0.05); padding: 0.85rem 1.25rem; border-radius: 10px; min-width: 190px;">
            <div style="font-size: 0.72rem; color: #9CA3AF; text-transform: uppercase; font-weight: 700;">Student 2</div>
            <div style="font-size: 0.92rem; font-weight: 700; color: #F59E0B; margin-top: 0.15rem;">${session.student2_name ? this.escapeHtml(session.student2_name) : 'Admin Pairing in Progress'}</div>
          </div>
          <div style="text-align: left; background: rgba(255, 255, 255, 0.05); padding: 0.85rem 1.25rem; border-radius: 10px; min-width: 190px;">
            <div style="font-size: 0.72rem; color: #9CA3AF; text-transform: uppercase; font-weight: 700;">Date, Time &amp; Access Code</div>
            <div style="font-size: 0.92rem; font-weight: 700; color: #F59E0B; margin-top: 0.15rem;">Pending Admin Setup</div>
          </div>
        </div>

        <div style="display: flex; gap: 0.75rem; justify-content: center; flex-wrap: wrap;">
          <button type="button" class="btn btn-secondary btn-sm" onclick="AvioraBuddy.loadBuddyHub()" style="background: rgba(255,255,255,0.15); color: #FFFFFF; border: none; font-weight: 700;">
            ↻ Refresh Admin Status
          </button>
          <button type="button" class="btn btn-primary btn-sm" onclick="AvioraBuddy.openJoinCodeModal()" style="font-weight: 700;">
            🔑 Enter Specific Admin Code
          </button>
        </div>
      </div>
    `;
  },

  escapeHtml(str) {
    if (!str) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  },

  renderSandboxDemo() {
    const defaultSession = {
      id: 9999,
      session_code: 'DEMO-PLAY',
      session_type: 'peer_study',
      subject: 'AP Calculus & Physics Battle Arena ($6)',
      topic: 'Live Quiz Bee, Equation Duel & Collaborative Whiteboard (30m Call)',
      scheduled_date: '2026-10-30',
      scheduled_time: '15:00 - 15:30 (30m)',
      duration_minutes: 30,
      student1_name: (Auth.currentUser ? Auth.currentUser.name : 'Student 1'),
      student1_avatar: (Auth.currentUser ? Auth.currentUser.avatar_url : '/assets/favicon.png'),
      student1_attended: 1,
      student2_name: 'Buddy Peer (Sophia)',
      student2_avatar: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=150&q=80',
      student2_attended: 1,
      tutor_name: null,
      room_status: 'open'
    };
    this.activeSession = defaultSession;
    this.renderArena(defaultSession, [
      { sender_name: 'Aviora AI Buddy Bot', message: 'Welcome to Aviora Buddy ($6 • 30-Minute Live Call)! Switch tabs above to challenge your buddy in Quiz Bees, Math Duels, Word Scrambles, or draw on the Whiteboard!' }
    ]);
  },

  startClassTimer() {
    if (this.classTimerInterval) clearInterval(this.classTimerInterval);
    if (this.activeSession && this.activeSession.status === 'completed') {
      this.classSecondsLeft = 0;
      this.updateTimerDisplay();
      return;
    }
    this.classSecondsLeft = 30 * 60; // 30-minute call
    this.updateTimerDisplay();
    this.classTimerInterval = setInterval(() => {
      if (this.classSecondsLeft > 0) {
        this.classSecondsLeft--;
        this.updateTimerDisplay();
      } else {
        clearInterval(this.classTimerInterval);
        this.classTimerInterval = null;
        showToast('30-Minute Aviora Buddy call duration concluded.', 'info');
        if (this.activeSession && this.activeSession.id !== 9999 && this.activeSession.status === 'active') {
          this.finishSession(this.activeSession.id, true);
        }
      }
    }, 1000);
  },

  updateTimerDisplay() {
    const mins = Math.floor(this.classSecondsLeft / 60);
    const secs = this.classSecondsLeft % 60;
    const formatted = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    const timerBadge = document.getElementById('buddy-arena-call-timer');
    if (timerBadge) {
      timerBadge.innerHTML = `⏱️ ${formatted} (30m Call)`;
    }
    const videoTimer = document.getElementById('buddy-video-call-timer');
    if (videoTimer) {
      videoTimer.textContent = formatted;
    }
  },

  renderAttendanceBanner(session) {
    const bannerContainer = document.getElementById('buddy-arena-attendance-banner');
    if (!bannerContainer) return;

    const currentUserId = Auth.currentUser ? Auth.currentUser.id : null;
    const isStudent1 = session.student1_id === currentUserId;
    const isStudent2 = session.student2_id === currentUserId;

    const s1Attended = !!session.student1_attended;
    const s2Attended = !!session.student2_attended;

    // Current user's attendance status & partner's attendance status
    const partnerAttended = isStudent1 ? s2Attended : (isStudent2 ? s1Attended : false);
    const userRefunded = isStudent1 ? !!session.student1_refunded : (isStudent2 ? !!session.student2_refunded : false);
    const partnerName = isStudent1 ? (session.student2_name || 'Study Partner') : (session.student1_name || 'Study Partner');

    let html = `
      <div style="background: rgba(0, 0, 0, 0.4); border: 1px solid rgba(255, 255, 255, 0.12); border-radius: 10px; padding: 0.65rem 0.95rem; display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 0.65rem;">
        <div style="display: flex; align-items: center; gap: 0.85rem; flex-wrap: wrap;">
          <div style="display: flex; align-items: center; gap: 0.4rem;">
            <span style="font-size: 0.73rem; color: #9CA3AF; text-transform: uppercase; font-weight: 700;">${this.escapeHtml(session.student1_name || 'Student 1')}:</span>
            ${s1Attended 
              ? '<span class="badge" style="background: rgba(16, 185, 129, 0.2); color: #34D399; border: 1px solid rgba(16, 185, 129, 0.4); font-size: 0.7rem; font-weight: 700; padding: 0.12rem 0.45rem; border-radius: 4px;">✓ Present</span>'
              : '<span class="badge" style="background: rgba(239, 68, 68, 0.15); color: #F87171; border: 1px solid rgba(239, 68, 68, 0.3); font-size: 0.7rem; font-weight: 700; padding: 0.12rem 0.45rem; border-radius: 4px;">⏳ Awaiting</span>'
            }
          </div>
          <div style="display: flex; align-items: center; gap: 0.4rem;">
            <span style="font-size: 0.73rem; color: #9CA3AF; text-transform: uppercase; font-weight: 700;">${this.escapeHtml(session.student2_name || 'Student 2')}:</span>
            ${s2Attended 
              ? '<span class="badge" style="background: rgba(16, 185, 129, 0.2); color: #34D399; border: 1px solid rgba(16, 185, 129, 0.4); font-size: 0.7rem; font-weight: 700; padding: 0.12rem 0.45rem; border-radius: 4px;">✓ Present</span>'
              : '<span class="badge" style="background: rgba(239, 68, 68, 0.15); color: #F87171; border: 1px solid rgba(239, 68, 68, 0.3); font-size: 0.7rem; font-weight: 700; padding: 0.12rem 0.45rem; border-radius: 4px;">⏳ Awaiting</span>'
            }
          </div>
        </div>

        <div style="font-size: 0.74rem; color: #D1D5DB; display: flex; align-items: center; gap: 0.45rem;">
          <span style="display: inline-block; width: 8px; height: 8px; border-radius: 50%; background: #10B981;"></span>
          <span>30-Minute Live Call Active</span>
        </div>
      </div>
    `;

    // If current student attended while partner has not attended
    if ((isStudent1 || isStudent2) && !partnerAttended) {
      if (userRefunded) {
        html += `
          <div style="margin-top: 0.55rem; background: rgba(16, 185, 129, 0.14); border: 1.5px solid #10B981; border-radius: 8px; padding: 0.65rem 0.95rem; color: #34D399; font-size: 0.8rem; display: flex; align-items: center; gap: 0.65rem;">
            <span style="font-size: 1.15rem;">💰</span>
            <div>
              <strong>Partner No-Show Refund Claimed ($6.00):</strong> This amount has been credited to your in-app wallet balance (non-withdrawable).
            </div>
          </div>
        `;
      } else {
        html += `
          <div style="margin-top: 0.55rem; background: rgba(198, 138, 40, 0.15); border: 1.5px solid var(--gold-400); border-radius: 8px; padding: 0.75rem 0.95rem; color: #FAF7F2; display: flex; align-items: center; justify-content: space-between; gap: 0.85rem; flex-wrap: wrap;">
            <div style="display: flex; align-items: center; gap: 0.65rem;">
              <span style="font-size: 1.25rem;">⏱️</span>
              <div style="font-size: 0.8rem; line-height: 1.45;">
                <div style="font-weight: 800; color: #F59E0B; margin-bottom: 0.15rem;">Partner Attendance Notice: ${this.escapeHtml(partnerName)} has not joined</div>
                <div style="color: #D1D5DB;">Under Aviora policy, since you attended while your partner did not, you are eligible for a <strong>$6.00 refund</strong> credited to your in-app wallet (non-withdrawable).</div>
              </div>
            </div>
            <button type="button" class="btn btn-primary btn-sm" onclick="AvioraBuddy.claimPartnerNoShowRefund(${session.id})" style="font-weight: 800; white-space: nowrap; font-size: 0.78rem; padding: 0.4rem 0.85rem;">
              💰 Claim $6 Wallet Refund
            </button>
          </div>
        `;
      }
    }

    bannerContainer.innerHTML = html;
  },

  async claimPartnerNoShowRefund(sessionId) {
    try {
      const token = Storage.getToken();
      const res = await fetch(`/api/buddy/session/${sessionId}/partner-noshow-refund`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${token}`,
          'Content-Type': 'application/json'
        }
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to claim partner no-show refund.');

      // Update wallet balance across student UI
      if (typeof Auth !== 'undefined' && data.wallet_balance !== undefined) {
        Auth.updateWalletBalance(data.wallet_balance, data.wallet_details?.tutorInfo || null, data.wallet_details || null);
        if (Auth.selectWalletEntity) {
          Auth.selectWalletEntity(`buddy_${sessionId}`);
        }
      }

      showToast(data.message || 'Partner no-show refund credited! $6.00 added to your in-app wallet.', 'success');

      if (this.activeSession && this.activeSession.id === sessionId) {
        const currentUserId = Auth.currentUser ? Auth.currentUser.id : null;
        if (this.activeSession.student1_id === currentUserId) {
          this.activeSession.student1_refunded = 1;
        } else {
          this.activeSession.student2_refunded = 1;
        }
        this.renderAttendanceBanner(this.activeSession);
      }
    } catch (err) {
      console.error('Claim partner no-show refund error:', err);
      showToast(err.message || 'Could not claim refund.', 'error');
    }
  },

  async promptCancelSession(sessionId, scheduledDate, scheduledTime) {
    try {
      // Calculate hours remaining until scheduled session
      let hoursUntil = Infinity;
      if (scheduledDate && !scheduledDate.includes('Pending')) {
        const timePart = scheduledTime ? scheduledTime.split('-')[0].trim() : '00:00';
        const timeMatch = timePart.match(/(\d{1,2}):(\d{2})/);
        if (timeMatch) {
          const hours = parseInt(timeMatch[1], 10);
          const minutes = parseInt(timeMatch[2], 10);
          const dateParts = scheduledDate.split('-');
          if (dateParts.length === 3) {
            const sessionDateTime = new Date(
              parseInt(dateParts[0], 10),
              parseInt(dateParts[1], 10) - 1,
              parseInt(dateParts[2], 10),
              hours,
              minutes,
              0
            );
            const now = new Date();
            hoursUntil = (sessionDateTime.getTime() - now.getTime()) / (1000 * 60 * 60);
          }
        }
      }

      let confirmPrompt = '';
      if (hoursUntil >= 3 || !scheduledDate || scheduledDate.includes('Pending')) {
        confirmPrompt = 'Cancellation Notice:\n\nYou are providing at least 3 hours notice before the scheduled Aviora Buddy session.\n\nUpon cancellation, a full $6.00 refund will be credited to your in-app wallet (non-withdrawable).\n\nDo you wish to proceed?';
      } else {
        confirmPrompt = '⚠️ Attendance & Refund Policy Warning:\n\nYou are cancelling with LESS than 3 hours notice before the scheduled session (or start time has passed).\n\nUnder Aviora Buddy policy, you are NOT eligible for a refund, and the fee already paid will be retained by the company.\n\nDo you still wish to cancel this session?';
      }

      if (!confirm(confirmPrompt)) return;

      const token = Storage.getToken();
      const res = await fetch(`/api/buddy/session/${sessionId}/cancel`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${token}`,
          'Content-Type': 'application/json'
        }
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to cancel session.');

      if (data.refund_credited && typeof Auth !== 'undefined' && data.wallet_balance !== undefined) {
        Auth.updateWalletBalance(data.wallet_balance, data.wallet_details?.tutorInfo || null, data.wallet_details || null);
        if (Auth.selectWalletEntity) {
          Auth.selectWalletEntity(`buddy_${sessionId}`);
        }
      }

      showToast(data.message, data.refund_credited ? 'success' : 'warning');
      await this.loadBuddyHub();
    } catch (err) {
      console.error('Cancel session error:', err);
      showToast(err.message || 'Failed to cancel buddy session.', 'error');
    }
  },

  renderArena(session, messages) {
    const arenaContainer = document.getElementById('buddy-arena-section');
    if (!arenaContainer) return;
    arenaContainer.style.display = 'block';

    const pendingContainer = document.getElementById('buddy-arena-pending-content');
    const activeContainer = document.getElementById('buddy-arena-active-content');
    if (pendingContainer) pendingContainer.style.display = 'none';
    if (activeContainer) activeContainer.style.display = 'block';

    // Update Topbar
    const titleEl = document.getElementById('buddy-arena-title');
    const codeEl = document.getElementById('buddy-arena-code-badge');
    const schedEl = document.getElementById('buddy-arena-schedule-badge');
    const s1NameEl = document.getElementById('buddy-player1-name');
    const s1AvatarEl = document.getElementById('buddy-player1-avatar');
    const s2NameEl = document.getElementById('buddy-player2-name');
    const s2AvatarEl = document.getElementById('buddy-player2-avatar');

    if (titleEl) titleEl.textContent = session.subject;
    if (codeEl) codeEl.textContent = `Code: ${session.session_code} • Limited to 2 People`;
    if (schedEl) {
      if (session.scheduled_date && session.scheduled_date !== 'Pending Admin Scheduling') {
        schedEl.textContent = `📅 ${session.scheduled_date} • ⏰ ${session.scheduled_time}`;
      } else {
        schedEl.textContent = '📅 Admin Confirmed Schedule (30m)';
      }
    }
    if (s1NameEl) s1NameEl.textContent = session.student1_name || 'Student 1';
    if (s1AvatarEl && session.student1_avatar) s1AvatarEl.src = session.student1_avatar;
    if (s2NameEl) s2NameEl.textContent = session.student2_name || 'Student 2';
    if (s2AvatarEl && session.student2_avatar) s2AvatarEl.src = session.student2_avatar;

    // Start 30-Minute Live Call Countdown Timer
    this.startClassTimer();

    // Render Attendance Status & Partner No-Show Refund Banner
    this.renderAttendanceBanner(session);

    // Render Post-Session Peer Rating Banner & Finish/Rate Header Control
    this.updateArenaPostSessionControls(session);
    this.renderPostSessionBanner(session);

    // Render Chat
    this.renderChatMessages(messages);

    // Render Current Game Tab
    this.switchGameTab(this.currentGame);
  },

  switchGameTab(gameKey) {
    this.currentGame = gameKey;

    document.querySelectorAll('.buddy-tab-btn').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.game === gameKey);
    });

    const stage = document.getElementById('buddy-game-stage');
    if (!stage) return;

    if (gameKey === 'quiz_bee') {
      this.renderQuizBee(stage);
    } else if (gameKey === 'math_duel') {
      this.renderMathDuel(stage);
    } else if (gameKey === 'word_scramble') {
      this.renderWordScramble(stage);
    } else if (gameKey === 'concept_match') {
      this.renderConceptMatch(stage);
    } else if (gameKey === 'logic_quest') {
      this.renderLogicQuest(stage);
    } else if (gameKey === 'discussion') {
      this.renderConversationalQuestions(stage);
    } else if (gameKey === 'whiteboard') {
      this.renderWhiteboard(stage);
    } else if (gameKey === 'video_call') {
      this.renderVideoCall(stage);
    }
  },

  // ==========================================
  // GAME 1: QUIZ BEE CHAMPIONSHIP
  // ==========================================
  renderQuizBee(stage) {
    const q = this.quizBank[this.quizIndex % this.quizBank.length];
    stage.innerHTML = `
      <div style="width: 100%; max-width: 680px;">
        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 1rem; color: rgba(255,255,255,0.7); font-size: 0.84rem;">
          <span class="badge-gold" style="font-size: 0.72rem; font-weight: 800;">🐝 Academic Quiz Bee • Question ${(this.quizIndex % this.quizBank.length) + 1} of ${this.quizBank.length}</span>
          <span>Category: <strong style="color: var(--gold-300);">${q.subject}</strong></span>
        </div>

        <div class="quiz-question-box">
          <h3 style="font-size: 1.25rem; font-weight: 800; color: #FFFFFF; line-height: 1.5; margin: 0;">
            ${q.question}
          </h3>
        </div>

        <div class="quiz-options-grid" id="quiz-options-container">
          ${q.options.map((opt, idx) => `
            <button type="button" class="quiz-option-btn" onclick="AvioraBuddy.handleQuizAnswer(${idx})">
              <span style="width: 28px; height: 28px; border-radius: 50%; background: rgba(255,255,255,0.08); display: flex; align-items: center; justify-content: center; font-weight: 800; font-size: 0.78rem;">
                ${['A', 'B', 'C', 'D'][idx]}
              </span>
              <span>${opt}</span>
            </button>
          `).join('')}
        </div>

        <div id="quiz-feedback-box" style="margin-top: 1.25rem; min-height: 48px; text-align: center;"></div>

        <div style="display: flex; justify-content: space-between; align-items: center; margin-top: 1.5rem; padding-top: 1rem; border-top: 1px solid rgba(255,255,255,0.08);">
          <div style="font-size: 0.8rem; color: rgba(255,255,255,0.6);">
            Streak Bonus: <strong style="color: var(--gold-400);">+${this.quizScores.streak * 20} pts</strong>
          </div>
          <button type="button" class="btn btn-outline-gold btn-sm" onclick="AvioraBuddy.nextQuizQuestion()" style="font-weight: 700;">
            Next Question →
          </button>
        </div>
      </div>
    `;
  },

  handleQuizAnswer(selectedIndex) {
    const q = this.quizBank[this.quizIndex % this.quizBank.length];
    const isCorrect = selectedIndex === q.correct;
    const buttons = document.querySelectorAll('#quiz-options-container .quiz-option-btn');
    const feedbackBox = document.getElementById('quiz-feedback-box');

    buttons.forEach((btn, idx) => {
      btn.disabled = true;
      if (idx === q.correct) {
        btn.classList.add('correct');
      } else if (idx === selectedIndex) {
        btn.classList.add('wrong');
      }
    });

    if (isCorrect) {
      this.quizScores.student1 += 100 + (this.quizScores.streak * 20);
      this.quizScores.streak++;
      if (feedbackBox) {
        feedbackBox.innerHTML = `
          <div style="background: rgba(16, 185, 129, 0.2); border: 1px solid #10B981; color: #34D399; padding: 0.65rem 1rem; border-radius: 8px; font-size: 0.84rem; font-weight: 700;">
            ✓ Correct! +${100 + (this.quizScores.streak * 20)} pts awarded! ${q.explanation}
          </div>
        `;
      }
      showToast('Correct! Great job on ' + q.subject, 'success');
    } else {
      this.quizScores.streak = 0;
      if (feedbackBox) {
        feedbackBox.innerHTML = `
          <div style="background: rgba(239, 68, 68, 0.2); border: 1px solid #EF4444; color: #F87171; padding: 0.65rem 1rem; border-radius: 8px; font-size: 0.84rem; font-weight: 600;">
            ✕ Incorrect. Correct answer was ${['A', 'B', 'C', 'D'][q.correct]}. ${q.explanation}
          </div>
        `;
      }
    }

    this.updateScoreboardDisplay();
  },

  nextQuizQuestion() {
    this.quizIndex++;
    const stage = document.getElementById('buddy-game-stage');
    if (stage) this.renderQuizBee(stage);
  },

  // ==========================================
  // GAME 2: MATH DUEL (EQUATION SPRINT)
  // ==========================================
  renderMathDuel(stage) {
    const item = this.mathDuelBank[this.mathCurrentIndex % this.mathDuelBank.length];
    stage.innerHTML = `
      <div class="math-duel-board">
        <span class="badge-gold" style="font-size: 0.72rem; font-weight: 800;">🔢 Math Duel • Round ${(this.mathCurrentIndex % this.mathDuelBank.length) + 1} of ${this.mathDuelBank.length}</span>
        
        <div class="math-equation-display">${item.equation}</div>

        <p style="color: rgba(255,255,255,0.7); font-size: 0.84rem; margin-bottom: 1.5rem;">
          Hint: <em>${item.hint}</em>. Type the exact solution and hit Submit!
        </p>

        <form onsubmit="event.preventDefault(); AvioraBuddy.submitMathAnswer();" class="math-duel-input-wrap">
          <input type="text" id="math-duel-input" class="form-control" placeholder="Type solution..." autocomplete="off" style="background: rgba(0,0,0,0.4); border: 1.5px solid rgba(198, 138, 40, 0.4); color: #fff; font-weight: 800; font-size: 1.15rem; text-align: center;" autofocus />
          <button type="submit" class="btn btn-primary" style="font-weight: 800; padding: 0 1.25rem;">Submit</button>
        </form>

        <div id="math-feedback-box" style="margin-top: 1.25rem; min-height: 40px;"></div>

        <div style="margin-top: 1.5rem; display: flex; justify-content: center;">
          <button type="button" class="btn btn-outline-gold btn-sm" onclick="AvioraBuddy.nextMathRound()">Skip / Next Equation →</button>
        </div>
      </div>
    `;
    setTimeout(() => {
      const inp = document.getElementById('math-duel-input');
      if (inp) inp.focus();
    }, 100);
  },

  submitMathAnswer() {
    const input = document.getElementById('math-duel-input');
    if (!input) return;
    const userVal = input.value.trim().toLowerCase();
    const item = this.mathDuelBank[this.mathCurrentIndex % this.mathDuelBank.length];
    const feedback = document.getElementById('math-feedback-box');

    if (userVal === item.answer.toLowerCase()) {
      this.quizScores.student1 += 150;
      if (feedback) {
        feedback.innerHTML = `<span style="color: #34D399; font-weight: 800; font-size: 0.95rem;">🎉 Spot on! +150 Points!</span>`;
      }
      showToast('Math Duel Winner! +150 Points!', 'success');
      this.updateScoreboardDisplay();
      setTimeout(() => this.nextMathRound(), 1200);
    } else {
      if (feedback) {
        feedback.innerHTML = `<span style="color: #F87171; font-weight: 700; font-size: 0.88rem;">Not quite. Try again or check the hint!</span>`;
      }
    }
  },

  nextMathRound() {
    this.mathCurrentIndex++;
    const stage = document.getElementById('buddy-game-stage');
    if (stage) this.renderMathDuel(stage);
  },

  // ==========================================
  // GAME 3: WORD SCRAMBLE (VOCAB MASTER)
  // ==========================================
  renderWordScramble(stage) {
    const item = this.scrambleBank[this.scrambleIndex % this.scrambleBank.length];
    const letters = item.scrambled.split(' ');

    stage.innerHTML = `
      <div style="width: 100%; max-width: 600px; text-align: center; background: rgba(255,255,255,0.04); border: 1px solid rgba(198, 138, 40, 0.25); border-radius: 16px; padding: 2.25rem;">
        <span class="badge-gold" style="font-size: 0.72rem; font-weight: 800;">🔤 Vocabulary Scramble • Word ${(this.scrambleIndex % this.scrambleBank.length) + 1}</span>
        
        <p style="color: var(--gold-300); font-size: 0.92rem; margin: 1rem 0 0.5rem 0; font-weight: 600;">
          "${item.clue}"
        </p>

        <div class="scramble-tiles-container">
          ${letters.map(l => `<div class="scramble-letter-tile">${l}</div>`).join('')}
        </div>

        <form onsubmit="event.preventDefault(); AvioraBuddy.submitScramble();" style="display: flex; gap: 0.75rem; max-width: 360px; margin: 1rem auto 0;">
          <input type="text" id="scramble-input" class="form-control" placeholder="Type unscrambled word..." style="background: rgba(0,0,0,0.4); border: 1.5px solid rgba(198, 138, 40, 0.4); color: #fff; font-weight: 800; text-transform: uppercase; text-align: center;" />
          <button type="submit" class="btn btn-primary" style="font-weight: 800;">Solve</button>
        </form>

        <div id="scramble-feedback" style="min-height: 38px; margin-top: 1rem;"></div>

        <button type="button" class="btn btn-outline-gold btn-sm" onclick="AvioraBuddy.nextScramble()" style="margin-top: 0.5rem;">Next Word →</button>
      </div>
    `;
  },

  submitScramble() {
    const input = document.getElementById('scramble-input');
    if (!input) return;
    const val = input.value.trim().toUpperCase();
    const item = this.scrambleBank[this.scrambleIndex % this.scrambleBank.length];
    const fb = document.getElementById('scramble-feedback');

    if (val === item.answer) {
      this.quizScores.student1 += 120;
      if (fb) fb.innerHTML = `<span style="color: #34D399; font-weight: 800;">✓ Correct! Word: ${item.answer} (+120 pts)</span>`;
      showToast('Unscrambled correctly! +120 pts', 'success');
      this.updateScoreboardDisplay();
      setTimeout(() => this.nextScramble(), 1200);
    } else {
      if (fb) fb.innerHTML = `<span style="color: #F87171; font-weight: 600;">Incorrect unscramble. Keep trying!</span>`;
    }
  },

  nextScramble() {
    this.scrambleIndex++;
    const stage = document.getElementById('buddy-game-stage');
    if (stage) this.renderWordScramble(stage);
  },

  // ==========================================
  // GAME 4: CONCEPT MATCH (MEMORY TILES)
  // ==========================================
  renderConceptMatch(stage) {
    this.conceptFlipped = [];
    this.conceptMatched = [];

    // Shuffle tiles
    const shuffled = [...this.conceptPairs].sort(() => Math.random() - 0.5);

    stage.innerHTML = `
      <div style="width: 100%; max-width: 680px; text-align: center;">
        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 1.25rem;">
          <span class="badge-gold" style="font-size: 0.72rem; font-weight: 800;">🃏 Concept Match • Pair Scientific Laws &amp; Formulas</span>
          <span style="font-size: 0.8rem; color: rgba(255,255,255,0.7);" id="concept-match-counter">Pairs Matched: 0 / 6</span>
        </div>

        <div class="concept-match-grid" id="concept-match-grid">
          ${shuffled.map(t => `
            <div class="concept-tile" id="tile-${t.id}" data-id="${t.id}" data-key="${t.matchKey}" onclick="AvioraBuddy.handleTileClick(${t.id}, '${t.matchKey}')">
              <span class="tile-hidden-content" style="display: none;">${t.text}</span>
              <span class="tile-back">✦</span>
            </div>
          `).join('')}
        </div>

        <div style="margin-top: 1.5rem;">
          <button type="button" class="btn btn-outline-gold btn-sm" onclick="AvioraBuddy.switchGameTab('concept_match')">🔄 Reset Board</button>
        </div>
      </div>
    `;
  },

  handleTileClick(tileId, matchKey) {
    if (this.conceptMatched.includes(tileId)) return;
    if (this.conceptFlipped.length >= 2) return;
    if (this.conceptFlipped.find(t => t.id === tileId)) return;

    const tileEl = document.getElementById(`tile-${tileId}`);
    if (!tileEl) return;

    tileEl.classList.add('flipped');
    const content = tileEl.querySelector('.tile-hidden-content');
    const back = tileEl.querySelector('.tile-back');
    if (content) content.style.display = 'block';
    if (back) back.style.display = 'none';

    this.conceptFlipped.push({ id: tileId, key: matchKey });

    if (this.conceptFlipped.length === 2) {
      const [first, second] = this.conceptFlipped;
      if (first.key === second.key) {
        // Matched!
        setTimeout(() => {
          document.getElementById(`tile-${first.id}`)?.classList.add('matched');
          document.getElementById(`tile-${second.id}`)?.classList.add('matched');
          this.conceptMatched.push(first.id, second.id);
          this.quizScores.student1 += 150;
          this.conceptFlipped = [];
          this.updateScoreboardDisplay();

          const counter = document.getElementById('concept-match-counter');
          if (counter) counter.textContent = `Pairs Matched: ${this.conceptMatched.length / 2} / 6`;

          if (this.conceptMatched.length === this.conceptPairs.length) {
            showToast('All 6 Concept Pairs Matched! Outstanding memory & physics fluency!', 'success');
          }
        }, 350);
      } else {
        // Not a match: flip back
        setTimeout(() => {
          [first, second].forEach(item => {
            const el = document.getElementById(`tile-${item.id}`);
            if (el) {
              el.classList.remove('flipped');
              const c = el.querySelector('.tile-hidden-content');
              const b = el.querySelector('.tile-back');
              if (c) c.style.display = 'none';
              if (b) b.style.display = 'block';
            }
          });
          this.conceptFlipped = [];
        }, 900);
      }
    }
  },

  // ==========================================
  // GAME 5: LOGIC & CODE RIDDLE QUEST
  // ==========================================
  renderLogicQuest(stage) {
    stage.innerHTML = `
      <div style="width: 100%; max-width: 640px; background: rgba(255,255,255,0.04); border: 1px solid rgba(198, 138, 40, 0.25); border-radius: 16px; padding: 2.25rem; text-align: center;">
        <span class="badge-gold" style="font-size: 0.72rem; font-weight: 800;">🧩 Logic &amp; Code Riddle Quest</span>
        
        <h3 style="color: #FFFFFF; font-size: 1.25rem; margin: 1.25rem 0 0.75rem 0; line-height: 1.5;">
          "I am a function that calls myself to solve smaller sub-problems until a base condition is met. What programming paradigm am I?"
        </h3>

        <div style="display: flex; gap: 0.75rem; justify-content: center; flex-wrap: wrap; margin: 1.5rem 0;">
          <button type="button" class="btn btn-outline-gold btn-sm" onclick="AvioraBuddy.answerLogic(true)">Recursion</button>
          <button type="button" class="btn btn-outline-gold btn-sm" onclick="AvioraBuddy.answerLogic(false)">Iteration</button>
          <button type="button" class="btn btn-outline-gold btn-sm" onclick="AvioraBuddy.answerLogic(false)">Polymorphism</button>
          <button type="button" class="btn btn-outline-gold btn-sm" onclick="AvioraBuddy.answerLogic(false)">Encapsulation</button>
        </div>

        <div id="logic-feedback" style="min-height: 40px;"></div>
      </div>
    `;
  },

  answerLogic(isCorrect) {
    const fb = document.getElementById('logic-feedback');
    if (isCorrect) {
      this.quizScores.student1 += 100;
      if (fb) fb.innerHTML = `<span style="color: #34D399; font-weight: 800;">✓ Correct! Recursion solves problems through self-reference and base cases. (+100 pts)</span>`;
      showToast('Correct logic answer! +100 pts', 'success');
      this.updateScoreboardDisplay();
    } else {
      if (fb) fb.innerHTML = `<span style="color: #F87171; font-weight: 600;">Not quite. Hint: A function calling itself!</span>`;
    }
  },

  // ==========================================
  // GAME 6: CONVERSATIONAL QUESTIONS (1 - 50)
  // ==========================================
  selectQuestion(id) {
    const num = parseInt(id, 10);
    if (isNaN(num) || num < 1 || num > 50) return;
    this.selectedQuestionId = num;
    this.discussionIndex = num - 1;
    const stage = document.getElementById('buddy-game-stage');
    if (stage) {
      this.renderConversationalQuestions(stage);
    }
  },

  filterQuestions(categoryKey) {
    this.currentQuestionFilter = categoryKey;
    const stage = document.getElementById('buddy-game-stage');
    if (stage) {
      this.renderConversationalQuestions(stage);
    }
  },

  pickRandomQuestion() {
    let pool = this.discussionBank;
    if (this.currentQuestionFilter && this.currentQuestionFilter !== 'all') {
      pool = pool.filter(q => q.categoryKey === this.currentQuestionFilter);
    }
    if (!pool || pool.length === 0) pool = this.discussionBank;
    const rand = pool[Math.floor(Math.random() * pool.length)];
    this.selectQuestion(rand.id);
  },

  toggleDiscussed(id) {
    const num = parseInt(id, 10);
    if (this.discussedQuestionIds.has(num)) {
      this.discussedQuestionIds.delete(num);
      this.discussedIds.delete(num);
    } else {
      this.discussedQuestionIds.add(num);
      this.discussedIds.add(num);
    }
    const stage = document.getElementById('buddy-game-stage');
    if (stage) {
      this.renderConversationalQuestions(stage);
    }
  },

  sendQuestionToChat(id) {
    const num = parseInt(id, 10);
    const q = this.discussionBank.find(item => item.id === num);
    if (!q) return;
    const msg = `💬 Conversational Question #${q.id} ("${q.title}"):\n"${q.question}"`;
    this.sendChatMessage(msg);
    if (typeof showToast === 'function') {
      showToast(`Question #${q.id} posted to Buddy Chat!`, 'success');
    }
  },

  renderConversationalQuestions(stage) {
    const activeId = this.selectedQuestionId || 1;
    const q = this.discussionBank.find(item => item.id === activeId) || this.discussionBank[0];
    const isDiscussed = this.discussedQuestionIds.has(q.id);

    // Filter pills
    const filterPills = [
      { key: 'all', label: 'All Questions (1–50)' },
      { key: 'lifestyle', label: '🌿 Lifestyle (#1–17)' },
      { key: 'routines', label: '⏰ Daily Routines (#18–34)' },
      { key: 'career', label: '💼 Career (#35–50)' }
    ];

    const filterPillsHtml = filterPills.map(f => `
      <button type="button" 
              class="discussion-filter-pill ${this.currentQuestionFilter === f.key ? 'active' : ''}" 
              onclick="AvioraBuddy.filterQuestions('${f.key}')">
        ${f.label}
      </button>
    `).join('');

    // Numbers Grid (1 to 50)
    const numbersGridHtml = this.discussionBank.map(item => {
      const isSelected = item.id === activeId;
      const discussed = this.discussedQuestionIds.has(item.id);
      const isDimmed = this.currentQuestionFilter !== 'all' && item.categoryKey !== this.currentQuestionFilter;
      return `
        <button type="button" 
                class="question-num-btn ${isSelected ? 'active' : ''} ${discussed ? 'discussed' : ''} ${isDimmed ? 'dimmed' : ''}" 
                onclick="AvioraBuddy.selectQuestion(${item.id})"
                title="Question #${item.id}: ${item.title}">
          ${item.id}
        </button>
      `;
    }).join('');

    // Guide points list
    const guidePointsHtml = (q.guidePoints || []).map(pt => `<li>${pt}</li>`).join('');

    stage.innerHTML = `
      <div class="conversational-board">
        <!-- Top Number Selector Bar -->
        <div class="conversational-header-box">
          <div class="conversational-title">
            <span>💬</span>
            <span>Conversational Questions</span>
            <span class="badge-gold" style="font-size: 0.72rem; padding: 0.15rem 0.5rem; font-weight: 800;">50 Questions</span>
          </div>
          <div class="conversational-subtitle">
            Select any number from 1 through 50 below to reveal a lifestyle, daily routine, or career prompt for you and your peer to discuss.
          </div>

          <!-- Category Filter Bar -->
          <div class="discussion-filter-pills">
            ${filterPillsHtml}
          </div>

          <!-- 50 Numbers Grid -->
          <div class="questions-number-grid">
            ${numbersGridHtml}
          </div>
        </div>

        <!-- Revealed Question Card -->
        <div class="revealed-question-card">
          <div class="revealed-question-topbar">
            <div class="revealed-question-meta">
              <span class="revealed-question-badge">Question #${q.id} of 50</span>
              <span class="badge-accent" style="font-size: 0.72rem; font-weight: 700;">${q.category}</span>
              ${isDiscussed ? '<span class="badge-gold" style="font-size: 0.7rem; background: rgba(16, 185, 129, 0.18); border-color: rgba(16, 185, 129, 0.4); color: #34D399; font-weight: 700;">✓ Topic Discussed</span>' : ''}
            </div>
            <div>
              <button type="button" class="btn btn-outline-gold btn-sm" onclick="AvioraBuddy.pickRandomQuestion()" style="font-size: 0.75rem; padding: 0.25rem 0.65rem;">
                🎲 Pick Random
              </button>
            </div>
          </div>

          <div class="revealed-question-title">${q.title}</div>
          
          <div class="revealed-question-text">
            "${q.question}"
          </div>

          <!-- Guided Discussion Angles for Duo -->
          <div class="revealed-guide-box">
            <div class="revealed-guide-header">
              <span>💡</span>
              <span>Key Discussion Angles for Peer Duo:</span>
            </div>
            <ul class="revealed-guide-list">
              ${guidePointsHtml}
            </ul>
          </div>

          <!-- Action Buttons -->
          <div class="revealed-actions-row">
            <div class="revealed-actions-left">
              <button type="button" class="btn btn-primary btn-sm" onclick="AvioraBuddy.sendQuestionToChat(${q.id})" style="display: inline-flex; align-items: center; gap: 0.4rem; font-weight: 700;">
                <span>💬</span>
                <span>Send Topic to Buddy Chat</span>
              </button>
              <button type="button" class="btn btn-outline-gold btn-sm" onclick="AvioraBuddy.toggleDiscussed(${q.id})" style="font-weight: 600;">
                ${isDiscussed ? '✓ Marked as Discussed' : 'Mark as Discussed'}
              </button>
            </div>

            <div class="revealed-actions-right">
              <button type="button" class="btn btn-secondary btn-sm" onclick="AvioraBuddy.selectQuestion(${q.id > 1 ? q.id - 1 : 50})" style="padding: 0.35rem 0.75rem;">
                ← Prev (#${q.id > 1 ? q.id - 1 : 50})
              </button>
              <button type="button" class="btn btn-secondary btn-sm" onclick="AvioraBuddy.selectQuestion(${q.id < 50 ? q.id + 1 : 1})" style="padding: 0.35rem 0.75rem;">
                Next (#${q.id < 50 ? q.id + 1 : 1}) →
              </button>
            </div>
          </div>
        </div>
      </div>
    `;
  },

  renderDiscussionTopics(stage) {
    this.renderConversationalQuestions(stage);
  },


  // ==========================================
  // SHARED WHITEBOARD
  // ==========================================
  renderWhiteboard(stage) {
    stage.innerHTML = `
      <div class="whiteboard-wrapper">
        <div class="whiteboard-toolbar">
          <div style="display: flex; align-items: center; gap: 0.5rem;">
            <span style="font-size: 0.75rem; font-weight: 700; color: #4B5563;">Ink Color:</span>
            <input type="color" value="${this.whiteboardColor}" onchange="AvioraBuddy.whiteboardColor = this.value" style="width: 28px; height: 28px; border: none; border-radius: 4px; cursor: pointer;" />
            <button type="button" class="btn btn-secondary btn-sm" onclick="AvioraBuddy.whiteboardColor = '#C68A28'" style="padding: 0.2rem 0.5rem; font-size: 0.72rem;">Gold</button>
            <button type="button" class="btn btn-secondary btn-sm" onclick="AvioraBuddy.whiteboardColor = '#1F2937'" style="padding: 0.2rem 0.5rem; font-size: 0.72rem;">Charcoal</button>
            <button type="button" class="btn btn-secondary btn-sm" onclick="AvioraBuddy.whiteboardColor = '#10B981'" style="padding: 0.2rem 0.5rem; font-size: 0.72rem;">Emerald</button>
            <button type="button" class="btn btn-secondary btn-sm" onclick="AvioraBuddy.whiteboardColor = '#FFFFFF'" style="padding: 0.2rem 0.5rem; font-size: 0.72rem;">Eraser</button>
          </div>
          <div style="display: flex; align-items: center; gap: 0.5rem;">
            <button type="button" class="btn btn-secondary btn-sm" onclick="AvioraBuddy.clearWhiteboard()" style="padding: 0.2rem 0.65rem; font-size: 0.74rem;">Clear Canvas</button>
          </div>
        </div>
        <canvas id="buddy-whiteboard-canvas"></canvas>
      </div>
    `;

    setTimeout(() => {
      const c = document.getElementById('buddy-whiteboard-canvas');
      if (c) {
        c.width = c.offsetWidth || 680;
        c.height = 360;
        this.whiteboardCtx = c.getContext('2d');
        this.initWhiteboard(c);
      }
    }, 60);
  },

  initWhiteboard(canvas) {
    let lastX = 0;
    let lastY = 0;

    const startDraw = (e) => {
      this.isDrawing = true;
      const rect = canvas.getBoundingClientRect();
      lastX = (e.clientX || (e.touches && e.touches[0].clientX)) - rect.left;
      lastY = (e.clientY || (e.touches && e.touches[0].clientY)) - rect.top;
    };

    const draw = (e) => {
      if (!this.isDrawing || !this.whiteboardCtx) return;
      const rect = canvas.getBoundingClientRect();
      const curX = (e.clientX || (e.touches && e.touches[0].clientX)) - rect.left;
      const curY = (e.clientY || (e.touches && e.touches[0].clientY)) - rect.top;

      this.whiteboardCtx.beginPath();
      this.whiteboardCtx.moveTo(lastX, lastY);
      this.whiteboardCtx.lineTo(curX, curY);
      this.whiteboardCtx.strokeStyle = this.whiteboardColor;
      this.whiteboardCtx.lineWidth = this.whiteboardColor === '#FFFFFF' ? 16 : this.whiteboardSize;
      this.whiteboardCtx.lineCap = 'round';
      this.whiteboardCtx.stroke();

      lastX = curX;
      lastY = curY;
    };

    const stopDraw = () => {
      this.isDrawing = false;
    };

    canvas.addEventListener('mousedown', startDraw);
    canvas.addEventListener('mousemove', draw);
    canvas.addEventListener('mouseup', stopDraw);
    canvas.addEventListener('mouseleave', stopDraw);

    canvas.addEventListener('touchstart', startDraw, { passive: true });
    canvas.addEventListener('touchmove', draw, { passive: true });
    canvas.addEventListener('touchend', stopDraw);
  },

  clearWhiteboard() {
    const canvas = document.getElementById('buddy-whiteboard-canvas');
    if (canvas && this.whiteboardCtx) {
      this.whiteboardCtx.clearRect(0, 0, canvas.width, canvas.height);
    }
  },

  // ==========================================
  // VIDEO / AUDIO CALL INTERFACE (30-Minute Call)
  // ==========================================
  renderVideoCall(stage) {
    const mins = Math.floor(this.classSecondsLeft / 60);
    const secs = this.classSecondsLeft % 60;
    const formatted = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;

    stage.innerHTML = `
      <div style="width: 100%; max-width: 680px; text-align: center;">
        <div style="margin-bottom: 1.25rem; background: rgba(0,0,0,0.35); border: 1px solid rgba(255,255,255,0.1); border-radius: 12px; padding: 0.85rem 1.25rem; display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 0.75rem;">
          <div style="text-align: left;">
            <div style="font-weight: 800; color: #FFFFFF; font-size: 0.95rem;">Live 30-Minute Duo Call</div>
            <div style="font-size: 0.74rem; color: #9CA3AF;">Audio &amp; HD Video Co-Learning Room</div>
          </div>
          <div style="background: rgba(16, 185, 129, 0.18); border: 1px solid rgba(16, 185, 129, 0.4); color: #34D399; font-weight: 800; font-size: 0.9rem; padding: 0.35rem 0.85rem; border-radius: 8px;">
            ⏱️ <span id="buddy-video-call-timer">${formatted}</span> (30m Call)
          </div>
        </div>

        <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 1rem; margin-bottom: 1.5rem;">
          <div style="background: #1A1F26; border: 2px solid var(--gold-400); border-radius: 14px; padding: 2rem 1rem; position: relative;">
            <img src="${this.activeSession?.student1_avatar || '/assets/favicon.png'}" style="width: 72px; height: 72px; border-radius: 50%; object-fit: cover; margin-bottom: 0.75rem; border: 2px solid var(--gold-400);" />
            <div style="font-weight: 800; color: #fff;">${this.escapeHtml(this.activeSession?.student1_name || 'Student 1')}</div>
            <div style="font-size: 0.74rem; color: #10B981; margin-top: 0.25rem;">● Audio/Video Active</div>
          </div>

          <div style="background: #1A1F26; border: 2px solid #10B981; border-radius: 14px; padding: 2rem 1rem; position: relative;">
            <img src="${this.activeSession?.student2_avatar || '/assets/favicon.png'}" style="width: 72px; height: 72px; border-radius: 50%; object-fit: cover; margin-bottom: 0.75rem; border: 2px solid #10B981;" />
            <div style="font-weight: 800; color: #fff;">${this.escapeHtml(this.activeSession?.student2_name || 'Buddy Peer')}</div>
            <div style="font-size: 0.74rem; color: #10B981; margin-top: 0.25rem;">● Audio/Video Active</div>
          </div>
        </div>

        <div style="display: flex; gap: 0.75rem; justify-content: center; align-items: center; flex-wrap: wrap;">
          <button type="button" class="btn btn-secondary btn-sm" onclick="showToast('Microphone toggled', 'info')">🎙️ Mute / Unmute</button>
          <button type="button" class="btn btn-secondary btn-sm" onclick="showToast('Camera toggled', 'info')">📹 Camera</button>
          <button type="button" class="btn btn-secondary btn-sm" onclick="showToast('Screen sharing initialized', 'info')">🖥️ Share Screen</button>
          <button type="button" class="btn btn-outline-gold btn-sm" onclick="AvioraBuddy.switchGameTab('quiz_bee')">Return to Games</button>
        </div>
      </div>
    `;
  },

  updateScoreboardDisplay() {
    const s1El = document.getElementById('buddy-player1-score');
    const s2El = document.getElementById('buddy-player2-score');
    if (s1El) s1El.textContent = this.quizScores.student1;
    if (s2El) s2El.textContent = this.quizScores.student2;
  },

  // ==========================================
  // IN-SESSION CHAT SYSTEM
  // ==========================================
  renderChatMessages(messages) {
    const container = document.getElementById('buddy-chat-messages-container');
    if (!container) return;

    const currentUserName = Auth.currentUser ? Auth.currentUser.name : '';

    container.innerHTML = (messages || []).map(m => {
      const isOwn = currentUserName && m.sender_name === currentUserName;
      return `
        <div class="buddy-chat-bubble ${isOwn ? 'own' : ''}">
          <div class="buddy-chat-bubble-author">${m.sender_name}</div>
          <div>${escapeHtmlStr(m.message)}</div>
        </div>
      `;
    }).join('');

    container.scrollTop = container.scrollHeight;
  },

  async sendChatMessage(msgText = null) {
    const input = document.getElementById('buddy-chat-input');
    const text = msgText || (input ? input.value.trim() : '');
    if (!text) return;

    if (input) input.value = '';

    if (!this.activeSession || this.activeSession.id === 9999) {
      // Demo session local append
      const container = document.getElementById('buddy-chat-messages-container');
      if (container) {
        const bubble = document.createElement('div');
        bubble.className = 'buddy-chat-bubble own';
        bubble.innerHTML = `<div class="buddy-chat-bubble-author">${Auth.currentUser ? Auth.currentUser.name : 'You'}</div><div>${escapeHtmlStr(text)}</div>`;
        container.appendChild(bubble);
        container.scrollTop = container.scrollHeight;
      }
      return;
    }

    try {
      const token = Storage.getToken();
      const res = await fetch(`/api/buddy/session/${this.activeSession.id}/message`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({ message: text })
      });
      const data = await res.json();
      if (res.ok && data.messages) {
        this.renderChatMessages(data.messages);
      }
    } catch (e) {
      console.warn('Send chat message error:', e);
    }
  },

  sendReaction(reaction) {
    this.sendChatMessage(reaction);
  },

  startChatPoll(sessionId) {
    if (this.chatPollTimer) clearInterval(this.chatPollTimer);
    if (!sessionId || sessionId === 9999) return;

    this.chatPollTimer = setInterval(async () => {
      try {
        const token = Storage.getToken();
        if (!token) return;
        const res = await fetch(`/api/buddy/session/${sessionId}`, {
          headers: { 'Authorization': `Bearer ${token}` }
        });
        const data = await res.json();
        if (res.ok) {
          if (data.messages) {
            this.renderChatMessages(data.messages);
          }
          if (data.session) {
            this.activeSession = data.session;
            this.renderAttendanceBanner(data.session);
            this.updateArenaPostSessionControls(data.session);
            this.renderPostSessionBanner(data.session);
            const currentUserId = Auth.currentUser ? Auth.currentUser.id : null;
            const isEnrolled = currentUserId && (data.session.student1_id === currentUserId || data.session.student2_id === currentUserId);
            if (
              data.session.status === 'completed' &&
              isEnrolled &&
              data.session.student2_id &&
              !data.session.my_rating &&
              !this._promptedRateSessions.has(sessionId)
            ) {
              this._promptedRateSessions.add(sessionId);
              this.openPartnerRatingModal(sessionId);
            }
          }
        }
      } catch (e) {}
    }, 4000);
  },

  // ==========================================
  // MODAL CREATION WORKFLOWS ($6)
  // ==========================================
  openPeerModal() {
    if (!this.isAuthenticatedUser()) {
      this.closeModal('modal-create-buddy-peer');
      if (typeof showToast === 'function') {
        showToast('Please log in to your account to book Aviora Buddy and proceed with transactions.', 'info');
      }
      window.location.hash = '#login';
      return;
    }

    const modal = document.getElementById('modal-create-buddy-peer');
    if (!modal) return;

    // Select Aviora Buddy in student wallet so the balance for Aviora Buddy appears
    if (typeof Auth !== 'undefined') {
      if (Auth.selectWalletEntity) {
        Auth.selectWalletEntity('buddy_all');
      }
      const buddyBal = Auth.getBuddyWalletBalance ? Auth.getBuddyWalletBalance() : 0;
      const fmt = (typeof AvioraCurrency !== 'undefined') ? AvioraCurrency.format(buddyBal) : `$${buddyBal.toFixed(2)}`;
      const balEl = document.getElementById('buddy-modal-wallet-balance');
      const useWrap = document.getElementById('buddy-modal-use-wallet-wrap');
      const useChk = document.getElementById('buddy-peer-use-wallet');
      const paypalChk = document.getElementById('buddy-peer-use-paypal');
      const submitBtn = document.getElementById('btn-submit-buddy-peer');
      if (balEl) balEl.textContent = fmt;

      const syncBuddyPayState = () => {
        const usingWallet = Boolean(useChk && useChk.checked);
        if (paypalChk) paypalChk.checked = !usingWallet;
        if (submitBtn) {
          submitBtn.textContent = usingWallet
            ? 'Pay $6.00 with Buddy Wallet & Submit Booking →'
            : 'Continue to Payment Step ($6.00) →';
        }
      };

      if (useWrap) {
        if (buddyBal >= 6.00) {
          useWrap.style.display = 'flex';
          if (useChk) {
            useChk.checked = true;
            useChk.onchange = syncBuddyPayState;
          }
        } else {
          useWrap.style.display = 'none';
          if (useChk) useChk.checked = false;
        }
      }
      syncBuddyPayState();
    }

    // Populate peers dropdown
    const select = document.getElementById('buddy-peer-select');
    if (select) {
      select.innerHTML = `
        <option value="">Admin Match (Pair with a compatible peer student)</option>
        ${this.peersList.map(p => `<option value="${p.id}">${p.name} — ${p.grade_level || 'Student'}</option>`).join('')}
      `;
    }

    const dateInp = document.getElementById('buddy-peer-date');
    if (dateInp) {
      dateInp.value = new Date().toISOString().split('T')[0];
    }

    this.showPeerStep(1);
    modal.classList.add('active');
  },

  showPeerStep(step = 1) {
    const s1 = document.getElementById('buddy-step-setup');
    const s2 = document.getElementById('buddy-step-payment');
    if (s1) s1.style.display = (step === 2) ? 'none' : 'block';
    if (s2) s2.style.display = (step === 2) ? 'block' : 'none';
  },

  openJoinCodeModal() {
    if (!this.isAuthenticatedUser()) {
      this.redirectGuestJoinAttempt();
      return;
    }
    const modal = document.getElementById('modal-join-buddy-code');
    const inp = document.getElementById('input-buddy-join-code');
    if (inp) inp.disabled = false;
    if (modal) modal.classList.add('active');
    setTimeout(() => {
      if (inp) inp.focus();
    }, 60);
  },

  closeModal(modalId) {
    const modal = document.getElementById(modalId);
    if (modal) modal.classList.remove('active');
  },

  async submitPeerSession() {
    const peerSelect = document.getElementById('buddy-peer-select');
    const subjectInp = document.getElementById('buddy-peer-subject');
    const topicInp = document.getElementById('buddy-peer-topic');
    const dateInp = document.getElementById('buddy-peer-date');
    const timeInp = document.getElementById('buddy-peer-time');
    const useWalletChk = document.getElementById('buddy-peer-use-wallet');
    const usePayPal = !(useWalletChk && useWalletChk.checked);

    const payload = {
      student2_id: peerSelect && peerSelect.value ? peerSelect.value : null,
      subject: subjectInp && subjectInp.value.trim() ? subjectInp.value.trim() : 'AP Calculus & Co-Learning Studio',
      topic: topicInp && topicInp.value.trim() ? topicInp.value.trim() : 'Quiz Bee, Math Duel & Conversational Questions',
      scheduled_date: dateInp && dateInp.value ? dateInp.value : 'Pending Admin Scheduling',
      scheduled_time: timeInp && timeInp.value ? timeInp.value : 'Pending Admin Scheduling',
      payment_method: usePayPal ? 'paypal' : 'wallet'
    };

    try {
      const token = Storage.getToken();
      if (!token) {
        showToast('Please log in with your student account to book Aviora Buddy ($6).', 'info');
        window.location.hash = '#login';
        return;
      }

      if (usePayPal && typeof AvioraPayments !== 'undefined' && AvioraPayments.startInlinePaymentFlow) {
        await AvioraPayments.startInlinePaymentFlow({
          containerId: 'buddy-paypal-inline-container',
          invoicePayload: {
            item_type: 'buddy_session',
            student2_id: payload.student2_id,
            subject: payload.subject,
            topic: payload.topic,
            requested_date: payload.scheduled_date,
            requested_time: payload.scheduled_time
          }
        });
        this.showPeerStep(2);
        return;
      }

      const res = await fetch('/api/buddy/create', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);

      if (typeof Auth !== 'undefined' && data.wallet_balance !== undefined) {
        Auth.updateWalletBalance(data.wallet_balance, data.wallet_details?.tutorInfo || null, data.wallet_details || null);
      }

      showToast(data.message || 'Aviora Buddy booking submitted! Status: Pending Admin Scheduling.', 'success');
      this.closeModal('modal-create-buddy-peer');
      await this.loadBuddyHub();

      if (data.session && data.session.status === 'active') {
        this.selectSession(data.session.id);
      }
    } catch (e) {
      showToast(e.message || 'Failed to book Aviora Buddy session.', 'error');
    }
  },

  async submitJoinCode() {
    if (!this.isAuthenticatedUser()) {
      this.redirectGuestJoinAttempt();
      return;
    }

    const input = document.getElementById('input-buddy-join-code');
    if (!input || !input.value.trim()) {
      showToast('Please enter your Buddy Code (e.g. BUDDY-7482)', 'warning');
      return;
    }

    try {
      const token = Storage.getToken();
      if (!token) {
        this.redirectGuestJoinAttempt();
        return;
      }

      const res = await fetch('/api/buddy/join', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({ session_code: input.value.trim().toUpperCase() })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);

      showToast(data.message || 'Access granted to your Aviora Buddy class!', 'success');
      this.closeModal('modal-join-buddy-code');
      await this.loadBuddyHub();

      if (data.session_id) {
        this.selectSession(data.session_id);
      }
    } catch (e) {
      showToast(e.message || 'Failed to join buddy session.', 'error');
    }
  },

  // ==========================================
  // POST-SESSION COMPLETION & PEER RATING WORKFLOW
  // ==========================================
  async handleNotificationLink(rawHash = null) {
    const h = rawHash || window.location.hash || '';
    if (!h.includes('?')) return false;
    const params = new URLSearchParams(h.split('?')[1] || '');
    const rateSessionId = params.get('rateSession');
    const sessionIdParam = params.get('session');
    const targetId = rateSessionId || sessionIdParam;
    if (!targetId) return false;

    const numId = parseInt(targetId, 10);
    if (Number.isNaN(numId)) return false;

    await this.selectSession(numId);
    if (rateSessionId && this.activeSession && this.activeSession.status === 'completed' && !this.activeSession.my_rating && this.activeSession.student2_id) {
      this.openPartnerRatingModal(numId);
    }
    return true;
  },

  updateArenaPostSessionControls(session) {
    const finishBtn = document.getElementById('btn-buddy-finish-session');
    const liveStatus = document.getElementById('buddy-arena-live-status');
    const isDemo = !session || session.id === 9999;
    const currentUserId = Auth.currentUser ? Auth.currentUser.id : null;
    const isEnrolled = Boolean(currentUserId && session && (session.student1_id === currentUserId || session.student2_id === currentUserId));

    if (liveStatus) {
      if (session && session.status === 'completed') {
        liveStatus.textContent = '✓ Session Completed';
        liveStatus.style.color = '#34D399';
      } else {
        liveStatus.textContent = '● Live 30-Min Call Arena';
        liveStatus.style.color = '#10B981';
      }
    }

    if (!finishBtn) return;
    if (isDemo || !session || !isEnrolled || session.status === 'cancelled' || session.status === 'pending') {
      finishBtn.style.display = 'none';
      return;
    }

    if (session.status === 'active') {
      finishBtn.style.display = 'inline-flex';
      finishBtn.textContent = '✓ Complete Session & Rate Buddy';
    } else if (session.status === 'completed' && session.student2_id && !session.my_rating) {
      finishBtn.style.display = 'inline-flex';
      finishBtn.textContent = '⭐ Rate Your Buddy';
    } else {
      finishBtn.style.display = 'none';
    }
  },

  renderPostSessionBanner(session) {
    const banner = document.getElementById('buddy-arena-post-session-banner');
    if (!banner) return;

    if (!session || session.id === 9999 || session.status !== 'completed') {
      banner.innerHTML = '';
      return;
    }

    const currentUserId = Auth.currentUser ? Auth.currentUser.id : null;
    const isStudent1 = session.student1_id === currentUserId;
    const isStudent2 = session.student2_id === currentUserId;
    if (!isStudent1 && !isStudent2) {
      banner.innerHTML = '';
      return;
    }

    const partnerName = isStudent1 ? (session.student2_name || 'Your Buddy Partner') : (session.student1_name || 'Your Buddy Partner');
    const hasPartner = Boolean(isStudent1 ? session.student2_id : session.student1_id);
    const myRating = session.my_rating;
    const partnerRating = session.partner_rating;

    banner.innerHTML = `
      <div style="background: rgba(198, 138, 40, 0.14); border: 1.5px solid rgba(198, 138, 40, 0.45); border-radius: 10px; padding: 0.75rem 1rem; display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 0.85rem;">
        <div style="font-size: 0.82rem; color: #FAF7F2; line-height: 1.5;">
          <div style="font-weight: 800; color: #F59E0B;">★ Post-Session Experience &amp; Peer Rating</div>
          ${myRating ? `
            <div>You rated <strong>${this.escapeHtml(partnerName)}</strong>: <strong style="color: #FBBF24;">${'★'.repeat(myRating.rating)}${'☆'.repeat(5 - myRating.rating)}</strong> (${myRating.rating}/5)${myRating.comment ? ` — "${this.escapeHtml(myRating.comment)}"` : ''}</div>
          ` : (hasPartner ? `
            <div>This session is complete. Rate your experience with <strong>${this.escapeHtml(partnerName)}</strong> — your rating is delivered via notification!</div>
          ` : `
            <div>This session is complete.</div>
          `)}
          ${partnerRating ? `
            <div style="margin-top: 0.25rem; color: #34D399;"><strong>${this.escapeHtml(partnerRating.reviewer_name)}</strong> rated you: <strong>${'★'.repeat(partnerRating.rating)}${'☆'.repeat(5 - partnerRating.rating)}</strong> (${partnerRating.rating}/5)${partnerRating.comment ? ` — "${this.escapeHtml(partnerRating.comment)}"` : ''}</div>
          ` : ''}
        </div>
        ${(!myRating && hasPartner) ? `
          <button type="button" class="btn btn-primary btn-sm" onclick="AvioraBuddy.openPartnerRatingModal(${session.id})" style="font-weight: 800; white-space: nowrap;">
            ⭐ Rate ${this.escapeHtml(partnerName)}
          </button>
        ` : ''}
      </div>
    `;
  },

  handleFinishOrRateClick() {
    if (!this.activeSession || this.activeSession.id === 9999) return;
    if (this.activeSession.status === 'completed') {
      this.openPartnerRatingModal(this.activeSession.id);
      return;
    }
    const doFinish = () => this.finishSession(this.activeSession.id, false);
    if (typeof showConfirm === 'function') {
      showConfirm(
        'Complete Aviora Buddy Session?',
        'Mark this Aviora Buddy session as completed so both you and your partner can rate your experience with each other?',
        doFinish,
        { confirmText: 'Complete & Rate Buddy' }
      );
    } else {
      doFinish();
    }
  },

  async finishSession(sessionId, isAutoTimeout = false) {
    try {
      const res = await API.completeBuddySession(sessionId);
      if (res.session) {
        this.activeSession = res.session;
      }
      if (this.classTimerInterval) {
        clearInterval(this.classTimerInterval);
        this.classTimerInterval = null;
      }
      this.classSecondsLeft = 0;
      this.updateTimerDisplay();

      await this.loadBuddyHub();
      await this.selectSession(sessionId);

      if (!isAutoTimeout) {
        showToast(res.message || 'Session completed! Rate your buddy experience now.', 'success');
      }
      if (this.activeSession && this.activeSession.student2_id && !this.activeSession.my_rating) {
        this._promptedRateSessions.add(sessionId);
        this.openPartnerRatingModal(sessionId);
      }
    } catch (err) {
      showToast(err.message || 'Could not complete Aviora Buddy session.', 'error');
    }
  },

  openPartnerRatingModal(sessionId) {
    const session = (this.activeSession && Number(this.activeSession.id) === Number(sessionId))
      ? this.activeSession
      : (this.allSessions || []).find(s => Number(s.id) === Number(sessionId));

    if (!session) {
      showToast('Aviora Buddy session details not found.', 'error');
      return;
    }
    if (session.my_rating) {
      showToast('You have already rated your buddy for this session.', 'info');
      return;
    }

    const currentUserId = Auth.currentUser ? Auth.currentUser.id : null;
    const isStudent1 = session.student1_id === currentUserId;
    const partnerName = isStudent1 ? (session.student2_name || 'Your Buddy Partner') : (session.student1_name || 'Your Buddy Partner');

    const modal = document.getElementById('modal-rate-buddy-partner');
    const titleEl = document.getElementById('buddy-rate-modal-title');
    const subEl = document.getElementById('buddy-rate-modal-subtitle');
    const sessInp = document.getElementById('buddy-rate-session-id');
    const commentInp = document.getElementById('buddy-rate-comment');

    if (sessInp) sessInp.value = String(session.id);
    if (titleEl) titleEl.textContent = `Rate Experience with ${partnerName}`;
    if (subEl) {
      subEl.textContent = `Session: ${session.subject} (${session.session_code}). Your rating will be delivered directly to ${partnerName} via notifications.`;
    }
    if (commentInp) commentInp.value = '';
    this.setPartnerRatingStar(5);

    if (modal) modal.classList.add('active');
  },

  setPartnerRatingStar(score) {
    const val = Math.max(1, Math.min(5, parseInt(score, 10) || 5));
    const hiddenInp = document.getElementById('buddy-rate-score');
    if (hiddenInp) hiddenInp.value = String(val);

    document.querySelectorAll('#buddy-rate-stars-row .buddy-star-btn').forEach(btn => {
      const s = parseInt(btn.dataset.star, 10);
      btn.style.color = s <= val ? '#F59E0B' : '#D1D5DB';
    });

    const labels = {
      1: '1 / 5 Stars — Needs Improvement',
      2: '2 / 5 Stars — Fair',
      3: '3 / 5 Stars — Good Partner',
      4: '4 / 5 Stars — Great Collaboration',
      5: '5 / 5 Stars — Outstanding Partner'
    };
    const labelEl = document.getElementById('buddy-rate-stars-label');
    if (labelEl) labelEl.textContent = labels[val] || `${val} / 5 Stars`;
  },

  async submitPartnerRating() {
    const sessionId = document.getElementById('buddy-rate-session-id')?.value;
    const rating = parseInt(document.getElementById('buddy-rate-score')?.value || '5', 10);
    const comment = (document.getElementById('buddy-rate-comment')?.value || '').trim();
    const submitBtn = document.getElementById('btn-submit-buddy-rating');

    if (!sessionId) return;

    try {
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = 'Sending Rating...';
      }
      const res = await API.rateBuddyPartner(sessionId, { rating, comment });
      showToast(res.message || 'Rating sent to your buddy via notifications!', 'success');
      this.closeModal('modal-rate-buddy-partner');
      if (res.session) {
        this.activeSession = res.session;
      }
      await this.loadBuddyHub();
      await this.selectSession(sessionId);
      if (typeof NotificationsUI !== 'undefined' && NotificationsUI.fetchNotifications) {
        NotificationsUI.fetchNotifications();
      }
    } catch (err) {
      showToast(err.message || 'Failed to submit rating.', 'error');
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = 'Send Rating & Notify Partner →';
      }
    }
  }
};