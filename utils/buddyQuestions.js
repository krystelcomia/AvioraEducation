/**
 * Aviora Buddy - Curated Natural Conversational Question Bank
 * Focuses strictly on lifestyle, daily routines, hobbies, interests,
 * habits, experiences, and personal preferences.
 * Zero numbering, zero stiff questionnaire templates, zero duplicates.
 */

const BUDDY_QUESTION_CATEGORIES = [
  { key: 'all', label: 'Any Topic', icon: '✨' },
  { key: 'lifestyle_habits', label: 'Lifestyle & Habits', icon: '🌿' },
  { key: 'routines', label: 'Daily Routines', icon: '☀️' },
  { key: 'hobbies_interests', label: 'Hobbies & Interests', icon: '🎨' },
  { key: 'experiences', label: 'Experiences', icon: '✈️' },
  { key: 'preferences', label: 'Personal Preferences', icon: '💛' }
];

const BUDDY_CONVERSATIONAL_QUESTIONS = [
  // ==========================================
  // LIFESTYLE & HABITS (20 distinct prompts)
  // ==========================================
  {
    question_key: 'lh_unhurried_sunday',
    concept_key: 'ideal_slow_day_pace',
    category_key: 'lifestyle_habits',
    category_label: 'Lifestyle & Habits',
    prompt_topic: 'Slow Days & Recharging',
    question: "If you wake up on a weekend with absolutely nothing on your calendar, how does that day naturally unfold for you?",
    follow_ups: [
      "Do you usually crave quiet time indoors or spontaneous plans outside?",
      "What usually ends up ruining a relaxing day if you're not careful?"
    ]
  },
  {
    question_key: 'lh_phone_away_habit',
    concept_key: 'digital_unplugging',
    category_key: 'lifestyle_habits',
    category_label: 'Lifestyle & Habits',
    prompt_topic: 'Screen-Free Moments',
    question: "When you actually put your phone in another room for an afternoon, what do you end up doing instead?",
    follow_ups: [
      "How long does it take before you stop reaching for notifications out of muscle memory?",
      "Which activity feels noticeably better when your phone isn't next to you?"
    ]
  },
  {
    question_key: 'lh_room_atmosphere',
    concept_key: 'living_space_vibe',
    category_key: 'lifestyle_habits',
    category_label: 'Lifestyle & Habits',
    prompt_topic: 'Personal Space',
    question: "What small detail in your bedroom or study corner—like lighting, scent, clutter, or background sound—changes your mood faster than you expect?",
    follow_ups: [
      "Are you someone who notices mess right away, or can you tune it out until later?",
      "What's the first thing you fix when a room starts feeling stale?"
    ]
  },
  {
    question_key: 'lh_unexpected_free_night',
    concept_key: 'bonus_free_evening',
    category_key: 'lifestyle_habits',
    category_label: 'Lifestyle & Habits',
    prompt_topic: 'Sudden Free Time',
    question: "Suppose an evening class or meeting gets canceled at the last minute—what is your instant instinct for those bonus two hours?",
    follow_ups: [
      "Do you usually catch up on rest or treat yourself to something fun?",
      "How often does that instinct turn into something you're actually glad you did?"
    ]
  },
  {
    question_key: 'lh_tiny_good_habit',
    concept_key: 'sticky_positive_habit',
    category_key: 'lifestyle_habits',
    category_label: 'Lifestyle & Habits',
    prompt_topic: 'Tiny Habits That Stuck',
    question: "What tiny everyday habit took almost zero willpower to start, yet quietly made your weeks feel noticeably better?",
    follow_ups: [
      "How did you stumble onto it or start doing it regularly?",
      "On busy days, what keeps that habit alive when bigger plans fall apart?"
    ]
  },
  {
    question_key: 'lh_social_battery_reset',
    concept_key: 'social_energy_recovery',
    category_key: 'lifestyle_habits',
    category_label: 'Lifestyle & Habits',
    prompt_topic: 'Social Battery',
    question: "After a super talkative weekend around lots of people, what kind of recharge brings your energy back fastest?",
    follow_ups: [
      "Can being around one close friend still feel restful, or do you need complete solitude?",
      "Do people who know you well usually recognize when your battery hits empty?"
    ]
  },
  {
    question_key: 'lh_stress_tell',
    concept_key: 'early_overwhelm_signals',
    category_key: 'lifestyle_habits',
    category_label: 'Lifestyle & Habits',
    prompt_topic: 'Spotting Overwhelm Early',
    question: "What's a weird little tell—like snacking late, procrastinating on texts, or cleaning random drawers—that shows you're getting stressed before you even admit it?",
    follow_ups: [
      "Once you notice that pattern kicking in, how do you gently slow yourself down?",
      "Did you notice that habit on your own or did someone point it out?"
    ]
  },
  {
    question_key: 'lh_impulsive_spend_value',
    concept_key: 'worthwhile_everyday_spending',
    category_key: 'lifestyle_habits',
    category_label: 'Lifestyle & Habits',
    prompt_topic: 'Everyday Comforts',
    question: "What relatively ordinary thing do you happily spend a bit extra on because it upgrades your daily life every time you use it?",
    follow_ups: [
      "On the flip side, what trendy purchase completely disappointed you?",
      "Is there a cheap convenience you used to rely on that you finally swapped out?"
    ]
  },
  {
    question_key: 'lh_sleep_sabotage',
    concept_key: 'late_night_wakefulness',
    category_key: 'lifestyle_habits',
    category_label: 'Lifestyle & Habits',
    prompt_topic: 'Late-Night Habits',
    question: "When you stay up way later than you meant to, is it usually because of entertainment, overthinking, or that sudden midnight burst of productivity?",
    follow_ups: [
      "What usually snaps you out of staying up for 'just ten more minutes'?",
      "Do late nights feel peaceful to you or do you mostly regret them the next day?"
    ]
  },
  {
    question_key: 'lh_outgrowing_habit',
    concept_key: 'changed_lifestyle_priority',
    category_key: 'lifestyle_habits',
    category_label: 'Lifestyle & Habits',
    prompt_topic: 'Outgrown Habits',
    question: "What was something you used to do all the time a couple of years ago that your current self almost never feels pulled toward anymore?",
    follow_ups: [
      "Did that change happen gradually without you noticing, or did something specific shift it?",
      "Is there any part of that old version of you that you kinda miss?"
    ]
  },
  {
    question_key: 'lh_weather_personality',
    concept_key: 'seasonal_energy_shift',
    category_key: 'lifestyle_habits',
    category_label: 'Lifestyle & Habits',
    prompt_topic: 'Weather & Mood',
    question: "Do rainy days make you feel cozy and focused, or do you practically run on sunlight like a houseplant?",
    follow_ups: [
      "How does your typical weekend look different during hot months versus rainy or cool months?",
      "What drink or food immediately feels right when the sky turns gray?"
    ]
  },
  {
    question_key: 'lh_procrastination_ritual',
    concept_key: 'avoidance_side_quests',
    category_key: 'lifestyle_habits',
    category_label: 'Lifestyle & Habits',
    prompt_topic: 'Productive Procrastination',
    question: "When you're putting off a big task, what random 'side quest' suddenly becomes urgent—like organizing folders, making tea, or rearranging tabs?",
    follow_ups: [
      "What tiny push usually gets you past that initial wall?",
      "Do you work better in long uninterrupted stretches or short sprints with treats in between?"
    ]
  },
  {
    question_key: 'lh_clutter_minimalism',
    concept_key: 'decluttering_attachment',
    category_key: 'lifestyle_habits',
    category_label: 'Lifestyle & Habits',
    prompt_topic: 'Keep vs. Toss',
    question: "Are you quick to donate and clear out things you don't use, or do you hold onto tickets, notebooks, and keepsakes for years?",
    follow_ups: [
      "What's the most random sentimental item you still keep around?",
      "How does a clean-out session affect how you feel the rest of the day?"
    ]
  },
  {
    question_key: 'lh_movement_mood',
    concept_key: 'physical_movement_style',
    category_key: 'lifestyle_habits',
    category_label: 'Lifestyle & Habits',
    prompt_topic: 'Moving Your Body',
    question: "What form of movement feels less like a chore and more like a sanity reset—long walks, stretching, cycling, dancing, or going hard at a sport?",
    follow_ups: [
      "Do you like company while moving around or is it sacred headphone time?",
      "When you skip movement for a week, where do you feel it first?"
    ]
  },
  {
    question_key: 'lh_eating_style_company',
    concept_key: 'mealtime_habits',
    category_key: 'lifestyle_habits',
    category_label: 'Lifestyle & Habits',
    prompt_topic: 'How You Eat',
    question: "When eating alone at home, do you sit down properly at a table or almost always pair your meal with a video, show, or podcast?",
    follow_ups: [
      "What's your comfort watch or background channel during a solo lunch?",
      "How different are your meals when cooking for others vs. just feeding yourself?"
    ]
  },
  {
    question_key: 'lh_patience_trigger',
    concept_key: 'everyday_pet_peeves',
    category_key: 'lifestyle_habits',
    category_label: 'Lifestyle & Habits',
    prompt_topic: 'Small Pet Peeves',
    question: "What tiny everyday annoyance gets under your skin way faster than major problems ever do?",
    follow_ups: [
      "Have you noticed yourself inheriting any habits or annoyances from your family?",
      "How do you usually cool off when minor things pile up in one afternoon?"
    ]
  },
  {
    question_key: 'lh_notification_sanity',
    concept_key: 'replying_speed_style',
    category_key: 'lifestyle_habits',
    category_label: 'Lifestyle & Habits',
    prompt_topic: 'Texting Habits',
    question: "Are you an instant responder who hates unread badges, or do you read messages mentally, reply in your head, and text back three days later?",
    follow_ups: [
      "Are voice notes charming or mildly stressful to receive when you're in public?",
      "Which friend group always drags you back into the chat?"
    ]
  },
  {
    question_key: 'lh_slow_living_anchor',
    concept_key: 'simple_offline_pleasure',
    category_key: 'lifestyle_habits',
    category_label: 'Lifestyle & Habits',
    prompt_topic: 'Offline Calm',
    question: "What analog, offline thing—like paper notebooks, real books, baking, or tinkering with your hands—still feels irreplaceable to you?",
    follow_ups: [
      "Why do you think screens still haven't replicated that feeling?",
      "Is there an offline hobby you've always wanted to adopt into your regular week?"
    ]
  },
  {
    question_key: 'lh_weekend_errand_mindset',
    concept_key: 'chores_pacing',
    category_key: 'lifestyle_habits',
    category_label: 'Lifestyle & Habits',
    prompt_topic: 'Chores & Reset',
    question: "Do you knock out laundry and errands Friday evening to keep the whole weekend open, or handle life chores piecemeal across Sunday?",
    follow_ups: [
      "Which chore feels weirdly satisfying once it's done, and which one gets delayed longest?",
      "Do you blast upbeat music to power through housework?"
    ]
  },
  {
    question_key: 'lh_environment_influence',
    concept_key: 'favorite_study_hangout',
    category_key: 'lifestyle_habits',
    category_label: 'Lifestyle & Habits',
    prompt_topic: 'Coffee Shops vs. Home',
    question: "Do you actually focus better surrounded by quiet cafe buzz and strangers working nearby, or do you need complete home privacy?",
    follow_ups: [
      "What's your ideal seat in a cafe—window bar, corner booth, or outdoor table?",
      "Does paying for a drink subtly guilt you into getting work done?"
    ]
  },

  // ==========================================
  // DAILY ROUTINES (20 distinct prompts)
  // ==========================================
  {
    question_key: 'rt_first_twenty_minutes',
    concept_key: 'waking_up_ritual',
    category_key: 'routines',
    category_label: 'Daily Routines',
    prompt_topic: 'First 20 Minutes Awake',
    question: "Be honest—what actually happens in the first twenty minutes after your alarm goes off versus what your ideal morning looks like?",
    follow_ups: [
      "Are you a single-alarm jumper or a five-snooze negotiator?",
      "What's the very first thing you drink or look at every morning?"
    ]
  },
  {
    question_key: 'rt_peak_brain_hour',
    concept_key: 'daily_focus_window',
    category_key: 'routines',
    category_label: 'Daily Routines',
    prompt_topic: 'Sharpest Hours',
    question: "At what exact hour of the day does your brain feel sharpest, and when does the dreaded energy crash usually hit?",
    follow_ups: [
      "How do you survive classes or meetings scheduled right during your low-energy slump?",
      "Has your natural rhythm changed compared to a few years back?"
    ]
  },
  {
    question_key: 'rt_evening_wind_down',
    concept_key: 'nighttime_shutdown_cue',
    category_key: 'routines',
    category_label: 'Daily Routines',
    prompt_topic: 'Clocking Out Mentally',
    question: "What signals to your brain that the 'work and responsibilities' part of the day is officially over so you can actually relax?",
    follow_ups: [
      "Do you change clothes, shower, dim lights, or watch something specific?",
      "What happens on nights when responsibilities leak straight until bedtime?"
    ]
  },
  {
    question_key: 'rt_commute_soundtrack',
    concept_key: 'transit_time_use',
    category_key: 'routines',
    category_label: 'Daily Routines',
    prompt_topic: 'Commute & Transit',
    question: "On buses, trains, or walks between places, do you fill every minute with music and podcasts, or enjoy spacing out watching the street go by?",
    follow_ups: [
      "Have you ever missed a stop or tuned out completely on autopilot?",
      "What album or podcast got you through weeks of commuting?"
    ]
  },
  {
    question_key: 'rt_weekday_lunch_habit',
    concept_key: 'midday_meal_break',
    category_key: 'routines',
    category_label: 'Daily Routines',
    prompt_topic: 'Midday Break',
    question: "Are you a meal-prepper who eats the same reliable thing all week, or do you decide lunch ten minutes before you're starving?",
    follow_ups: [
      "What's your go-to quick meal when your fridge feels practically empty?",
      "Does a heavy lunch wipe out your afternoon motivation?"
    ]
  },
  {
    question_key: 'rt_planning_style',
    concept_key: 'calendar_notes_system',
    category_key: 'routines',
    category_label: 'Daily Routines',
    prompt_topic: 'Keeping Track of Life',
    question: "How do you keep track of deadlines and plans—sticky notes, a messy mental list, phone calendar alerts, or color-coded planners?",
    follow_ups: [
      "Have you ever downloaded a fancy productivity app, obsessed over setting it up, and abandoned it three days later?",
      "When life gets chaotic, which system actually survives?"
    ]
  },
  {
    question_key: 'rt_caffeine_dependency',
    concept_key: 'daily_drink_ritual',
    category_key: 'routines',
    category_label: 'Daily Routines',
    prompt_topic: 'Morning Fuel',
    question: "What's your non-negotiable morning or afternoon drink—iced coffee, hot tea, matcha, plain ice water—and does making it feel like a mini ritual?",
    follow_ups: [
      "Does caffeine actually wake you up or do you just love the taste and habit?",
      "How late in the afternoon can you drink caffeine without regretting it at night?"
    ]
  },
  {
    question_key: 'rt_sunday_reset',
    concept_key: 'weekly_prep_sunday',
    category_key: 'routines',
    category_label: 'Daily Routines',
    prompt_topic: 'Sunday Night Feeling',
    question: "What does a typical Sunday evening look like for you—calm reset before Monday, frantic homework sprint, or pure denial until morning?",
    follow_ups: [
      "What one prep step on Sunday makes Monday morning feel dramatically easier?",
      "Do you usually get excited for a fresh week or feel the Sunday scaries?"
    ]
  },
  {
    question_key: 'rt_midday_slump_cure',
    concept_key: 'afternoon_recharge_trick',
    category_key: 'routines',
    category_label: 'Daily Routines',
    prompt_topic: 'Beating the 3 PM Wall',
    question: "When your eyes glaze over mid-afternoon, what's the quickest fix that genuinely wakes you back up—a 20-minute nap, cold water, snack, or stepping outside?",
    follow_ups: [
      "Can you take quick power naps cleanly or do you wake up disoriented for an hour?",
      "What snack instantly perks up your afternoon?"
    ]
  },
  {
    question_key: 'rt_pack_bag_timing',
    concept_key: 'night_before_vs_rush',
    category_key: 'routines',
    category_label: 'Daily Routines',
    prompt_topic: 'Ready Night Before vs. Rush',
    question: "Do you lay out clothes and pack your bag the night before, or enjoy living dangerously during a ten-minute morning scramble?",
    follow_ups: [
      "What's the funniest or most annoying item you constantly forget at home?",
      "How much buffer time do you give yourself before needing to leave the door?"
    ]
  },
  {
    question_key: 'rt_study_desk_startup',
    concept_key: 'work_session_warm_up',
    category_key: 'routines',
    category_label: 'Daily Routines',
    prompt_topic: 'Starting Focus Blocks',
    question: "Before diving into a tough assignment, do you have a warm-up ritual—putting on a specific playlist, tidying your desk, or starting with one tiny warm-up task?",
    follow_ups: [
      "Do lyrics distract you while reading, or can you tune out music completely?",
      "How long can you stay locked in before you naturally need a breather?"
    ]
  },
  {
    question_key: 'rt_digital_hygiene',
    concept_key: 'tabs_and_inbox_habits',
    category_key: 'routines',
    category_label: 'Daily Routines',
    prompt_topic: 'Browser Tabs & Photos',
    question: "Are you a '47 browser tabs open for emotional support' person, or someone who closes every window neatly before shutting your laptop?",
    follow_ups: [
      "What's your camera roll like—thousands of unsorted screenshots or carefully organized albums?",
      "How many unread emails are sitting in your main inbox right now?"
    ]
  },
  {
    question_key: 'rt_bedtime_scroll_battle',
    concept_key: 'late_night_screen_boundary',
    category_key: 'routines',
    category_label: 'Daily Routines',
    prompt_topic: 'Last Thing Before Sleep',
    question: "What's usually the very last thing you watch, read, or listen to right before falling asleep?",
    follow_ups: [
      "Do you fall asleep faster to quiet darkness, rain sounds, or someone talking in a podcast?",
      "What makes you feel way more rested the moment you open your eyes?"
    ]
  },
  {
    question_key: 'rt_cooking_weekday_energy',
    concept_key: 'tired_evening_dinner',
    category_key: 'routines',
    category_label: 'Daily Routines',
    prompt_topic: 'Tired Weeknight Dinners',
    question: "When you come home exhausted on a Wednesday evening, what low-effort meal saves the day without breaking the bank?",
    follow_ups: [
      "Do you enjoy experimenting with new recipes on weeknights or saving creativity for weekends?",
      "What's the one kitchen tool or appliance you rely on most?"
    ]
  },
  {
    question_key: 'rt_unexpected_day_derail',
    concept_key: 'routine_disruption_recovery',
    category_key: 'routines',
    category_label: 'Daily Routines',
    prompt_topic: 'When Plans Fall Apart',
    question: "If something throws off your morning completely, can you smoothly salvage the afternoon, or does it feel like the whole day went off-script?",
    follow_ups: [
      "What tiny reset helps you start the afternoon fresh like a second morning?",
      "Are you pretty flexible with sudden changes or do you secretly hate surprises in your schedule?"
    ]
  },
  {
    question_key: 'rt_fresh_air_daily',
    concept_key: 'stepping_outdoors_habit',
    category_key: 'routines',
    category_label: 'Daily Routines',
    prompt_topic: 'Stepping Outside Daily',
    question: "During busy weeks, do you naturally find excuses to step outside for fresh air, or can two full days pass before you notice you haven't left the house?",
    follow_ups: [
      "What neighborhood errand or quick walk reliably gets you out the door?",
      "Notice any difference in how you sleep on days you spend more time outside?"
    ]
  },
  {
    question_key: 'rt_saturday_morning_contrast',
    concept_key: 'weekday_vs_weekend_shift',
    category_key: 'routines',
    category_label: 'Daily Routines',
    prompt_topic: 'Weekday vs. Weekend',
    question: "How sharply does your wake-up time and routine flip between weekdays and Saturdays?",
    follow_ups: [
      "Do you keep a semi-steady wake-up time or sleep till noon guilt-free?",
      "What's your favorite weekend breakfast you'd never have time to make on Tuesday?"
    ]
  },
  {
    question_key: 'rt_post_class_transition',
    concept_key: 'after_school_decompression',
    category_key: 'routines',
    category_label: 'Daily Routines',
    prompt_topic: 'Right After Class/Work',
    question: "Right after finishing your last class or task of the day, do you jump straight into chores/homework or take an intentional thirty-minute cooldown?",
    follow_ups: [
      "What does that cooldown look like—lying flat on the floor, snacks, music, or chatting with someone?",
      "Does resting first make it easier or harder to get started again?"
    ]
  },
  {
    question_key: 'rt_music_in_routine',
    concept_key: 'daily_listening_moments',
    category_key: 'routines',
    category_label: 'Daily Routines',
    prompt_topic: 'Soundtrack Moments',
    question: "Which everyday routine—showering, cooking dinner, cleaning, or commuting—feels flat-out incomplete without music playing?",
    follow_ups: [
      "Do you play the exact same playlist on loop for months or constantly hunt for new songs?",
      "Ever judge a task by how many songs long it takes?"
    ]
  },
  {
    question_key: 'rt_monthly_refresh_ritual',
    concept_key: 'periodic_life_cleanup',
    category_key: 'routines',
    category_label: 'Daily Routines',
    prompt_topic: 'Reset Rituals',
    question: "Do you have a small monthly or weekly reset ritual—like fresh bedsheets, clearing photos, or changing your wallpaper—that makes life feel organized again?",
    follow_ups: [
      "How soon after doing a deep clean does your desk slowly slide back toward chaos?",
      "What chore feels way more therapeutic than people give it credit for?"
    ]
  },

  // ==========================================
  // HOBBIES & INTERESTS (20 distinct prompts)
  // ==========================================
  {
    question_key: 'hb_lose_track_of_time',
    concept_key: 'flow_state_hobby',
    category_key: 'hobbies_interests',
    category_label: 'Hobbies & Interests',
    prompt_topic: 'Flow-State Activities',
    question: "What activity makes you look up at the clock and realize two hours vanished without you checking your phone once?",
    follow_ups: [
      "How old were you when you first realized you genuinely enjoyed doing that?",
      "Do you like doing it quietly alone or sharing progress with friends?"
    ]
  },
  {
    question_key: 'hb_rabbit_hole_topic',
    concept_key: 'deep_dive_curiosity',
    category_key: 'hobbies_interests',
    category_label: 'Hobbies & Interests',
    prompt_topic: 'Random Rabbit Holes',
    question: "What completely random topic could you easily spend two hours reading or watching videos about at midnight, even though it has zero connection to school?",
    follow_ups: [
      "What's the most interesting piece of trivia you picked up from going down that rabbit hole?",
      "Do you usually tumble down new topics often or stay loyal to a few obsessions?"
    ]
  },
  {
    question_key: 'hb_play_for_fun_only',
    concept_key: 'imperfect_enjoyable_craft',
    category_key: 'hobbies_interests',
    category_label: 'Hobbies & Interests',
    prompt_topic: 'Zero-Pressure Fun',
    question: "Is there something creative or playful you love doing even though you don't care at all about becoming 'great' or expert at it?",
    follow_ups: [
      "Ever notice hobbies stop feeling fun the moment you compare yourself to pros online?",
      "What hobby would you try tomorrow if embarrassing beginner phases didn't exist?"
    ]
  },
  {
    question_key: 'hb_comfort_media_rewatch',
    concept_key: 'comfort_shows_books_games',
    category_key: 'hobbies_interests',
    category_label: 'Hobbies & Interests',
    prompt_topic: 'Comfort Rewatches',
    question: "Which movie, series, book, or video game could you comfortably revisit over and over whenever life feels noisy?",
    follow_ups: [
      "What about it still hits the spot even when you know every scene or line?",
      "Do you prefer trying brand-new stories or returning to cozy favorites?"
    ]
  },
  {
    question_key: 'hb_wish_learned_younger',
    concept_key: 'bucket_list_skill',
    category_key: 'hobbies_interests',
    category_label: 'Hobbies & Interests',
    prompt_topic: 'Skill Wishlist',
    question: "If someone dropped three free months of private lessons for any hobby—an instrument, martial art, cooking cuisine, animation, anything—what would you pick?",
    follow_ups: [
      "Have you ever actually watched beginner tutorials for it on a whim?",
      "What would be the very first thing you'd try making or performing?"
    ]
  },
  {
    question_key: 'hb_niche_interest_pride',
    concept_key: 'quirky_passionate_interest',
    category_key: 'hobbies_interests',
    category_label: 'Hobbies & Interests',
    prompt_topic: 'Niche Fascinations',
    question: "What's a niche interest or subculture you find fascinating that most friends don't quite understand until you explain it enthusiastically?",
    follow_ups: [
      "What first sparked your curiosity about it?",
      "Is there a specific community or creator that makes that world especially welcoming?"
    ]
  },
  {
    question_key: 'hb_creative_outlet',
    concept_key: 'hands_on_making',
    category_key: 'hobbies_interests',
    category_label: 'Hobbies & Interests',
    prompt_topic: 'Making Something',
    question: "When you want to create rather than just consume things online, what medium feels most natural—writing, sketching, playlists, cooking, photo edits, or building?",
    follow_ups: [
      "Do you like showing what you made to others or keeping it in a private folder/notebook?",
      "How does creating something change your mood compared to scrolling?"
    ]
  },
  {
    question_key: 'hb_music_discovery_style',
    concept_key: 'finding_new_music',
    category_key: 'hobbies_interests',
    category_label: 'Hobbies & Interests',
    prompt_topic: 'Music Taste & Vibes',
    question: "How do you usually discover new music—friend recommendations, movie soundtracks, deep playlists, or letting algorithms surprise you?",
    follow_ups: [
      "What genre or artist surprises people most when they see your top played list?",
      "Ever get a song so stuck in your head you play it twenty times in one afternoon?"
    ]
  },
  {
    question_key: 'hb_collecting_or_curating',
    concept_key: 'curated_collections',
    category_key: 'hobbies_interests',
    category_label: 'Hobbies & Interests',
    prompt_topic: 'Collecting & Curating',
    question: "Do you find yourself collecting or curating anything—sneakers, stationery, vintage mugs, quotes, board games, plants, or cool recipes?",
    follow_ups: [
      "Which piece in your collection has the funniest backstory behind how you got it?",
      "Are you picky about quality over quantity?"
    ]
  },
  {
    question_key: 'hb_childhood_interest_reborn',
    concept_key: 'nostalgic_kid_hobby',
    category_key: 'hobbies_interests',
    category_label: 'Hobbies & Interests',
    prompt_topic: 'Childhood Favorites',
    question: "What childhood game, craft, or outdoor pastime still secretly sounds fun enough that you'd happily play it with friends today?",
    follow_ups: [
      "Why do kids' hobbies feel so effortless compared to adult hobbies?",
      "Have you ever revisited a childhood hobby recently and felt strangely nostalgic?"
    ]
  },
  {
    question_key: 'hb_friendly_competition',
    concept_key: 'games_and_sports_spirit',
    category_key: 'hobbies_interests',
    category_label: 'Hobbies & Interests',
    prompt_topic: 'Playful Competition',
    question: "In board games, trivia, or casual sports with friends, are you strictly there for laughs or does your hidden competitive streak quietly come out?",
    follow_ups: [
      "Which game always turns a calm hangout into dramatic chaos in your group?",
      "Are you better at team strategy games or solo puzzle challenges?"
    ]
  },
  {
    question_key: 'hb_learning_for_curiosity',
    concept_key: 'self_taught_fun_topic',
    category_key: 'hobbies_interests',
    category_label: 'Hobbies & Interests',
    prompt_topic: 'Self-Taught Curiosities',
    question: "What was the last completely optional thing you taught yourself just because you were curious how it worked?",
    follow_ups: [
      "Was learning it easier or way trickier than YouTube tutorials made it look?",
      "Did that skill end up coming in handy unexpectedly?"
    ]
  },
  {
    question_key: 'hb_outdoor_adventure_vibe',
    concept_key: 'nature_recreation',
    category_key: 'hobbies_interests',
    category_label: 'Hobbies & Interests',
    prompt_topic: 'Outdoors & Nature',
    question: "If you had a full day outdoors with good weather, would you pick hiking a scenic trail, reading under a tree at a park, swimming, or biking through town?",
    follow_ups: [
      "Do you bring snacks and a backpack like an expedition planner, or walk out with just keys and water?",
      "What natural scenery calms you faster—oceans, mountains, forests, or wide open parks?"
    ]
  },
  {
    question_key: 'hb_documentary_or_story',
    concept_key: 'storytelling_fascination',
    category_key: 'hobbies_interests',
    category_label: 'Hobbies & Interests',
    prompt_topic: 'Stories That Hook You',
    question: "Do true stories and documentaries pull you in more, or rich fictional worlds where you can completely escape reality for a while?",
    follow_ups: [
      "What's the last documentary or movie that stuck in your head for days afterward?",
      "Do you love reading spoilers beforehand or protecting surprises at all costs?"
    ]
  },
  {
    question_key: 'hb_food_experimentation',
    concept_key: 'kitchen_creativity',
    category_key: 'hobbies_interests',
    category_label: 'Hobbies & Interests',
    prompt_topic: 'Cooking & Food Craft',
    question: "When you cook or bake something for fun, do you follow recipes strictly to the gram or improvise like a chaotic scientist?",
    follow_ups: [
      "What dish or dessert have you gotten weirdly proud of making from scratch?",
      "What kitchen disaster story still makes you laugh?"
    ]
  },
  {
    question_key: 'hb_photography_eye',
    concept_key: 'capturing_moments',
    category_key: 'hobbies_interests',
    category_label: 'Hobbies & Interests',
    prompt_topic: 'Noticing Little Details',
    question: "When you pull out your camera to snap a random photo, what usually catches your eye—sunsets, funny signs, plated food, pets, architecture, or candid friends?",
    follow_ups: [
      "Do you prefer living in the moment with zero photos or capturing lots of memories?",
      "What's a photo on your phone right now that instantly makes you smile?"
    ]
  },
  {
    question_key: 'hb_podcast_video_essay',
    concept_key: 'long_form_listening',
    category_key: 'hobbies_interests',
    category_label: 'Hobbies & Interests',
    prompt_topic: 'Long-Form Favorites',
    question: "Between quick 30-second clips and deep 45-minute video essays or podcasts, which format actually leaves you happier after watching?",
    follow_ups: [
      "What creator, host, or podcast makes even boring errands entertaining?",
      "Have you ever stayed parked in a chair just to hear the last ten minutes of an episode?"
    ]
  },
  {
    question_key: 'hb_language_culture_curiosity',
    concept_key: 'cultural_exploration',
    category_key: 'hobbies_interests',
    category_label: 'Hobbies & Interests',
    prompt_topic: 'Cultures & Languages',
    question: "Is there another language, cuisine, or pop culture scene from another country that you genuinely love following?",
    follow_ups: [
      "What was your gateway—music, dramas, anime, food, or traveling?",
      "Picked up any fun phrases or idioms from it yet?"
    ]
  },
  {
    question_key: 'hb_abandoned_phase_funny',
    concept_key: 'short_lived_hobby_phase',
    category_key: 'hobbies_interests',
    category_label: 'Hobbies & Interests',
    prompt_topic: 'Short-Lived Obsessions',
    question: "What was the funniest short-lived hobby phase where you went all-in buying supplies for a week and then barely touched it again?",
    follow_ups: [
      "Do those supplies still sit neatly in a closet waiting for a comeback?",
      "Would you ever give it a low-pressure second try?"
    ]
  },
  {
    question_key: 'hb_live_events_energy',
    concept_key: 'concerts_festivals_museums',
    category_key: 'hobbies_interests',
    category_label: 'Hobbies & Interests',
    prompt_topic: 'Live Events',
    question: "What kind of live outing excites you more—screaming along at a concert, wandering a quiet art museum, catching a night market, or cheering at a live game?",
    follow_ups: [
      "What's the best live event or local pop-up you've gone to with friends?",
      "Are you first inline early or fashionably cutting it close?"
    ]
  },

  // ==========================================
  // EXPERIENCES (20 distinct prompts)
  // ==========================================
  {
    question_key: 'ex_spontaneous_yes',
    concept_key: 'unexpected_detour_memory',
    category_key: 'experiences',
    category_label: 'Experiences',
    prompt_topic: 'Spontaneous Yes',
    question: "Tell me about a time you almost stayed home out of tiredness or hesitation, said 'yes' anyway, and ended up with a great story.",
    follow_ups: [
      "What pushed you to actually get ready and go?",
      "Did that memory make you say yes more easily afterward?"
    ]
  },
  {
    question_key: 'ex_unexpected_trip_highlight',
    concept_key: 'memorable_travel_moment',
    category_key: 'experiences',
    category_label: 'Experiences',
    prompt_topic: 'Travel Moments',
    question: "On a trip or day out somewhere new, what unplanned moment—like getting lost in a neat alley or finding a tiny stall—beat the famous tourist spots?",
    follow_ups: [
      "Who were you with when that happened?",
      "Are you a spreadsheet itinerary traveler or a 'let's wander and see' explorer?"
    ]
  },
  {
    question_key: 'ex_kind_stranger',
    concept_key: 'stranger_kindness_memory',
    category_key: 'experiences',
    category_label: 'Experiences',
    prompt_topic: 'Small Kindnesses',
    question: "Have you ever experienced a tiny moment of kindness from a stranger that somehow stayed etched in your memory years later?",
    follow_ups: [
      "Why do you think such small gestures carry so much weight?",
      "When have you gotten the chance to pass a moment like that forward?"
    ]
  },
  {
    question_key: 'ex_funny_disaster',
    concept_key: 'awkward_funny_story',
    category_key: 'experiences',
    category_label: 'Experiences',
    prompt_topic: 'Embarrassing-Turned-Funny',
    question: "What minor disaster felt mortifying in the exact second it happened, yet turned into one of your funniest stories later?",
    follow_ups: [
      "How long did it take before you could finally laugh about it?",
      "Did the people there remember it too, or did you worry way more than they noticed?"
    ]
  },
  {
    question_key: 'ex_first_time_courage',
    concept_key: 'stepping_outside_comfort',
    category_key: 'experiences',
    category_label: 'Experiences',
    prompt_topic: 'Trying Something New',
    question: "When was the last time you tried something as a complete beginner where you felt awkward at first—how did it feel afterward?",
    follow_ups: [
      "What scared you most beforehand vs. how gentle reality actually was?",
      "Did trying it make you bolder about signing up for unfamiliar things?"
    ]
  },
  {
    question_key: 'ex_unforgettable_meal',
    concept_key: 'memorable_food_memory',
    category_key: 'experiences',
    category_label: 'Experiences',
    prompt_topic: 'Unforgettable Meal',
    question: "Think of a meal you still remember vividly—was it incredible because of the food itself, or mostly because of who you ate it with and where you were?",
    follow_ups: [
      "Could you describe the setting like a movie scene?",
      "Ever gone back chasing that same taste and realized half the magic was the moment?"
    ]
  },
  {
    question_key: 'ex_changing_opinion',
    concept_key: 'surprised_by_changing_mind',
    category_key: 'experiences',
    category_label: 'Experiences',
    prompt_topic: 'Changing Your Mind',
    question: "What's something you swore you'd dislike—a food, band, place, or activity—until experiencing it firsthand totally flipped your opinion?",
    follow_ups: [
      "Who convinced you to give it a real shot?",
      "What else do friends swear is amazing that you still haven't tried?"
    ]
  },
  {
    question_key: 'ex_late_night_talk',
    concept_key: 'deep_friend_conversation',
    category_key: 'experiences',
    category_label: 'Experiences',
    prompt_topic: 'Unforgettable Conversations',
    question: "Have you ever been sitting somewhere ordinary—like a parked car, diner, or dorm hallway—and ended up in a two-hour conversation you never wanted to end?",
    follow_ups: [
      "What tends to make a conversation open up naturally instead of feeling like small talk?",
      "Do you enjoy asking deep questions or mostly listening while friends open up?"
    ]
  },
  {
    question_key: 'ex_weather_adventure',
    concept_key: 'memorable_weather_event',
    category_key: 'experiences',
    category_label: 'Experiences',
    prompt_topic: 'Caught in the Weather',
    question: "What's your best story about getting caught in sudden heavy rain, intense heat, or wild wind while completely unprepared?",
    follow_ups: [
      "Did you sprint for cover or just laugh and give up trying to stay dry?",
      "Who got soaked right alongside you?"
    ]
  },
  {
    question_key: 'ex_proud_quiet_win',
    concept_key: 'underrated_personal_win',
    category_key: 'experiences',
    category_label: 'Experiences',
    prompt_topic: 'Quiet Personal Wins',
    question: "What moment made you quietly proud of yourself recently, even if nobody else knew how much effort it took behind the scenes?",
    follow_ups: [
      "How did you celebrate or acknowledge it for yourself?",
      "Do you share wins right away or keep most victories low-key?"
    ]
  },
  {
    question_key: 'ex_teacher_mentor_spark',
    concept_key: 'memorable_educator_moment',
    category_key: 'experiences',
    category_label: 'Experiences',
    prompt_topic: 'Unforgettable Advice',
    question: "What casual remark from a friend, parent, coach, or teacher stuck with you way longer than they probably ever realized?",
    follow_ups: [
      "Why did those exact words hit differently at that moment?",
      "Have you ever passed that same encouragement on to someone younger?"
    ]
  },
  {
    question_key: 'ex_celebration_tradition',
    concept_key: 'favorite_holiday_or_birthday',
    category_key: 'experiences',
    category_label: 'Experiences',
    prompt_topic: 'Favorite Celebrations',
    question: "Think back to one of your favorite birthdays or holidays—what tiny tradition or gathering made it feel so warm?",
    follow_ups: [
      "Are there family recipes or silly annual traditions you hope never disappear?",
      "Prefer huge surprise parties or intimate dinners with your closest circle?"
    ]
  },
  {
    question_key: 'ex_cultural_eye_opener',
    concept_key: 'new_perspective_moment',
    category_key: 'experiences',
    category_label: 'Experiences',
    prompt_topic: 'Perspective Shifts',
    question: "When did seeing how another family, school, or neighborhood does ordinary life make you rethink something you always thought was 'normal'?",
    follow_ups: [
      "Was it something small like meal schedules, greetings, or house rules?",
      "Did you adopt any of their ways afterward?"
    ]
  },
  {
    question_key: 'ex_lost_in_city',
    concept_key: 'navigating_unfamiliar_place',
    category_key: 'experiences',
    category_label: 'Experiences',
    prompt_topic: 'Figuring It Out On the Fly',
    question: "Tell me about a time a plan went sideways—missed ride, dead phone, wrong turn—and how you figured out a solution on the spot.",
    follow_ups: [
      "Do you stay surprisingly calm in mini-emergencies or panic first then laugh later?",
      "Who's the best travel or errand buddy to have when things go wrong?"
    ]
  },
  {
    question_key: 'ex_nostalgic_sound_smell',
    concept_key: 'sensory_memory_trigger',
    category_key: 'experiences',
    category_label: 'Experiences',
    prompt_topic: 'Instant Time Travel',
    question: "What specific smell, song, or weather scent instantly teleports you back to a childhood summer or specific chapter of life?",
    follow_ups: [
      "Who shows up first in your head whenever you catch that scent or hear that track?",
      "Funny how senses remember details our brains forgot, isn't it?"
    ]
  },
  {
    question_key: 'ex_friendship_origin',
    concept_key: 'how_close_friend_met',
    category_key: 'experiences',
    category_label: 'Experiences',
    prompt_topic: 'How Friendships Started',
    question: "How did you meet one of your closest friends—was it instant connection or one of those funny 'we barely talked for months until one random day' stories?",
    follow_ups: [
      "What random moment turned you from acquaintances into real friends?",
      "What's your favorite inside joke that makes zero sense to outsiders?"
    ]
  },
  {
    question_key: 'ex_creative_project_rush',
    concept_key: 'making_something_proudly',
    category_key: 'experiences',
    category_label: 'Experiences',
    prompt_topic: 'Building Under Pressure',
    question: "Have you ever pulled together a presentation, event, gift, or creative project last-minute and felt shocked at how good it actually came out?",
    follow_ups: [
      "Do you secretly thrive slightly on deadline adrenaline or hate every second of it?",
      "What was the moment you stepped back and thought, 'Wait, that actually worked!'?"
    ]
  },
  {
    question_key: 'ex_solo_outing_enjoyment',
    concept_key: 'enjoyable_solo_day_out',
    category_key: 'experiences',
    category_label: 'Experiences',
    prompt_topic: 'Going Solo',
    question: "Have you ever taken yourself out solo—to a cafe, bookstore, walk, or movie—and realized doing things alone felt unexpectedly peaceful?",
    follow_ups: [
      "What solo outing still feels slightly awkward vs. totally relaxing?",
      "Why do you think people hesitate to go places alone at first?"
    ]
  },
  {
    question_key: 'ex_animal_encounter',
    concept_key: 'memorable_pet_animal_moment',
    category_key: 'experiences',
    category_label: 'Experiences',
    prompt_topic: 'Pets & Animals',
    question: "Did you grow up with pets or have a memorable encounter with a neighborhood dog, stray cat, or wildlife that had tons of personality?",
    follow_ups: [
      "Are you quick to stop and pet every friendly animal you pass on the street?",
      "If you could guarantee zero mess or vet bills, what pet would you bring home today?"
    ]
  },
  {
    question_key: 'ex_turning_point_year',
    concept_key: 'year_of_biggest_growth',
    category_key: 'experiences',
    category_label: 'Experiences',
    prompt_topic: 'Chapters That Shaped You',
    question: "Looking back at the past few years, which season of your life felt like you grew or changed the most as a person?",
    follow_ups: [
      "What changed about your daily confidence or priorities during that stretch?",
      "What would your younger self from two years ago be happiest to see today?"
    ]
  },

  // ==========================================
  // PERSONAL PREFERENCES (20 distinct prompts)
  // ==========================================
  {
    question_key: 'pr_dream_hangout_spot',
    concept_key: 'ideal_neighborhood_setting',
    category_key: 'preferences',
    category_label: 'Personal Preferences',
    prompt_topic: 'Ideal Neighborhood Vibe',
    question: "If you could wake up tomorrow living in a walkable cozy city quarter, a quiet lakeside town, or a sun-soaked coastal neighborhood, which calls to you most?",
    follow_ups: [
      "What kind of local shop would need to be within a five-minute walk from your door?",
      "Could you handle ultra-quiet small-town nights long-term, or do you miss city lights?"
    ]
  },
  {
    question_key: 'pr_sweet_vs_savory',
    concept_key: 'craving_flavor_profile',
    category_key: 'preferences',
    category_label: 'Personal Preferences',
    prompt_topic: 'Food Cravings',
    question: "When a random snack craving hits at night, do you reach straight for salty/savory comfort food or something sweet and dessert-y?",
    follow_ups: [
      "What's your undefeated late-night snack champion?",
      "Is there one food combination you stand by that gets judged at the dinner table?"
    ]
  },
  {
    question_key: 'pr_spontaneous_vs_planned',
    concept_key: 'social_planning_preference',
    category_key: 'preferences',
    category_label: 'Personal Preferences',
    prompt_topic: 'Plans vs. Spontaneity',
    question: "Are you happier when hangout plans sit neatly on the calendar three days early, or when someone texts 'Get dressed, we're getting food in fifteen minutes'?",
    follow_ups: [
      "How does your answer change when it's a busy school week vs. break?",
      "Are you usually the friend who organizes the group or the one who shows up for the vibe?"
    ]
  },
  {
    question_key: 'pr_gifting_style',
    concept_key: 'gift_giving_receiving',
    category_key: 'preferences',
    category_label: 'Personal Preferences',
    prompt_topic: 'Thoughtful Gifts',
    question: "What feels more meaningful to receive—a super practical item you use daily, a handmade or written note, or sharing an experience like concert tickets or dinner?",
    follow_ups: [
      "Do you keep a secret notes list all year whenever friends mention wanting something?",
      "What's the best small gift you've ever given someone?"
    ]
  },
  {
    question_key: 'pr_ideal_group_size',
    concept_key: 'social_gathering_size',
    category_key: 'preferences',
    category_label: 'Personal Preferences',
    prompt_topic: 'Social Circles',
    question: "Where are you at your absolute happiest socially—1-on-1 over coffee, a tight table of three or four friends, or a lively house full of people?",
    follow_ups: [
      "At bigger parties, do you float through every group or adopt one corner friend for an hour?",
      "How fast does your favorite vibe change depending on who's there?"
    ]
  },
  {
    question_key: 'pr_cinema_vs_couch',
    concept_key: 'movie_watching_style',
    category_key: 'preferences',
    category_label: 'Personal Preferences',
    prompt_topic: 'Movies & Shows',
    question: "Prefer dressing up for a big movie theater screen with overpriced popcorn, or piling blankets on the couch at home with pause privileges?",
    follow_ups: [
      "Do you like binging a whole show in one weekend or pacing one episode a night?",
      "What genre instantly grabs your attention from a trailer?"
    ]
  },
  {
    question_key: 'pr_morning_vs_midnight_vibe',
    concept_key: 'time_of_day_favorite',
    category_key: 'preferences',
    category_label: 'Personal Preferences',
    prompt_topic: 'Favorite Time of Day',
    question: "What's your favorite hour in a 24-hour cycle—golden sunrise calm, lively midday sunshine, sunset breeze, or peaceful midnight quiet?",
    follow_ups: [
      "What happens during that hour that feels uniquely peaceful?",
      "If you could add two extra hours anywhere in the day, where would you stick them?"
    ]
  },
  {
    question_key: 'pr_fashion_comfort_balance',
    concept_key: 'everyday_style_priority',
    category_key: 'preferences',
    category_label: 'Personal Preferences',
    prompt_topic: 'Personal Style',
    question: "When getting dressed for an ordinary day, does comfort win 100% of the time or does putting together a sharp outfit noticeably lift your mood?",
    follow_ups: [
      "What piece of clothing feels like instant confidence whenever you put it on?",
      "Are you a neutrals/earthy tones loyalist or do you love bold colors and patterns?"
    ]
  },
  {
    question_key: 'pr_soundscape_preference',
    concept_key: 'ambient_noise_level',
    category_key: 'preferences',
    category_label: 'Personal Preferences',
    prompt_topic: 'Quiet vs. Ambient Buzz',
    question: "When relaxing indoors, do you prefer dead-silent calm, gentle rain/ambient lo-fi, or familiar chatter from a background show?",
    follow_ups: [
      "Can sudden loud noises in quiet rooms snap your focus right away?",
      "What ambient sound makes any room feel ten times cozier?"
    ]
  },
  {
    question_key: 'pr_cuisine_forever',
    concept_key: 'favorite_food_cuisine',
    category_key: 'preferences',
    category_label: 'Personal Preferences',
    prompt_topic: 'Food Loyalties',
    question: "If you had to narrow restaurants down to just two cuisines for an entire year—comfort street food, noodles, cozy cafes, home-style dishes, or global flavors—what stays?",
    follow_ups: [
      "Can you tolerate real spice or does mild already make your eyes water?",
      "Do you always order your tried-and-true favorite at restaurants or gamble on a random menu item?"
    ]
  },
  {
    question_key: 'pr_text_vs_call_preference',
    concept_key: 'communication_channel_choice',
    category_key: 'preferences',
    category_label: 'Personal Preferences',
    prompt_topic: 'Catching Up',
    question: "For catching up with someone close, would you rather trade funny texts all week, jump on a quick spontaneous call, or save stories for seeing each other in person?",
    follow_ups: [
      "Do unexpected phone calls feel warmly personal or like a tiny jump scare?",
      "What friend can call you after months without any awkwardness?"
    ]
  },
  {
    question_key: 'pr_workspace_minimal_vs_cozy',
    concept_key: 'desk_setup_style',
    category_key: 'preferences',
    category_label: 'Personal Preferences',
    prompt_topic: 'Desk Aesthetic',
    question: "If you built your dream study desk today, would it be sleek and ultra-minimal or lively with plants, warm lamps, framed photos, and fun trinkets?",
    follow_ups: [
      "What one object always earns a permanent spot next to your keyboard?",
      "Prefer crisp daylight overhead or warm cozy desk lamps at night?"
    ]
  },
  {
    question_key: 'pr_holiday_style_choice',
    concept_key: 'vacation_pace_style',
    category_key: 'preferences',
    category_label: 'Personal Preferences',
    prompt_topic: 'Dream Getaway Pace',
    question: "Picture your ideal week off—non-stop sightseeing exploring twenty neighborhoods, or renting one cozy cabin/beach house with zero alarms and nowhere to be?",
    follow_ups: [
      "Are you tired on the flight home because you crammed too much in, or relaxed?",
      "What's one destination at the top of your personal wishlist right now?"
    ]
  },
  {
    question_key: 'pr_learning_style_preference',
    concept_key: 'how_you_learn_best',
    category_key: 'preferences',
    category_label: 'Personal Preferences',
    prompt_topic: 'How Things Click',
    question: "When picking up something totally new, do things click fastest when someone shows you live, when you jump in and mess up by trial-and-error, or when you read steps quietly?",
    follow_ups: [
      "Does learning alongside a buddy make hard topics way less intimidating?",
      "Do you like visual diagrams, real examples, or hands-on practice first?"
    ]
  },
  {
    question_key: 'pr_early_bird_vs_night_owl',
    concept_key: 'natural_sleep_chronotype',
    category_key: 'preferences',
    category_label: 'Personal Preferences',
    prompt_topic: 'Sunrise vs. Midnight',
    question: "Honestly, if schedules didn't exist at all, would your body happily settle into early-bird sunrises or true night-owl 2 AM living?",
    follow_ups: [
      "Have you ever tried forcing yourself to become the opposite type?",
      "Do you feel most creative when the house is asleep or right as sunlight hits?"
    ]
  },
  {
    question_key: 'pr_honesty_or_gentle_feedback',
    concept_key: 'feedback_tone_preference',
    category_key: 'preferences',
    category_label: 'Personal Preferences',
    prompt_topic: 'Honesty Style',
    question: "When asking a friend for honest feedback—say on an outfit, draft, or idea—do you prefer blunt 'change this right away' honesty or gentle encouragement first?",
    follow_ups: [
      "How do you usually phrase honest advice when friends ask you?",
      "Whose taste and opinion do you trust almost blindly?"
    ]
  },
  {
    question_key: 'pr_cafe_order_signature',
    concept_key: 'signature_cafe_drink_treat',
    category_key: 'preferences',
    category_label: 'Personal Preferences',
    prompt_topic: 'Go-To Cafe Order',
    question: "Walk into a nice bakery or cafe right now—what drink and pastry combination feels like your signature order?",
    follow_ups: [
      "Do you ever stray toward wild seasonal drinks or stick firmly to what never fails?",
      "Sweet buttery pastry, savory toast, or both at once?"
    ]
  },
  {
    question_key: 'pr_home_cooked_or_dining_out',
    concept_key: 'eating_in_vs_out',
    category_key: 'preferences',
    category_label: 'Personal Preferences',
    prompt_topic: 'Home Cooking vs. Dining Out',
    question: "On a celebratory night, do you love getting dressed up to try a buzzy restaurant, or staying comfy in sweatpants over homemade comfort food?",
    follow_ups: [
      "What makes a restaurant feel special beyond just the prices?",
      "Who's the best home cook you know personally?"
    ]
  },
  {
    question_key: 'pr_roadtrip_role',
    concept_key: 'group_roadtrip_personality',
    category_key: 'preferences',
    category_label: 'Personal Preferences',
    prompt_topic: 'Road Trip Roles',
    question: "On a long car ride with friends, what job do you naturally claim—DJ on aux duty, co-pilot navigator with snacks, non-stop storyteller, or fast asleep before the highway?",
    follow_ups: [
      "What kind of road trip music keeps everyone awake on mile 80?",
      "Best highway pit-stop snack—chips, iced drinks, or bakery stops?"
    ]
  },
  {
    question_key: 'pr_superpower_everyday_convenience',
    concept_key: 'playful_daily_life_wish',
    category_key: 'preferences',
    category_label: 'Personal Preferences',
    prompt_topic: 'Playful Everyday Luxury',
    question: "Forget dramatic superhero powers—what tiny everyday convenience wish would upgrade your lifestyle, like instant teleporting across traffic, never needing laundry, or meals cleaning themselves?",
    follow_ups: [
      "How many extra hours a week would that tiny superpower hand right back to you?",
      "Wait—would cooking lose any charm if cleanup magically vanished?"
    ]
  }
];

module.exports = {
  BUDDY_QUESTION_CATEGORIES,
  BUDDY_CONVERSATIONAL_QUESTIONS
};
