// Athlete app "How to" answers (/a/[token]/help). Plain text, no AI -
// short answers to the questions athletes actually get stuck on, matched
// by a simple word search. Anything they can't find goes to their coach
// ("Message my coach"), not to VIS BUILD support.

export type AthleteHelpItem = { id: string; q: string; a: string[]; keywords?: string };

export const ATHLETE_HELP: AthleteHelpItem[] = [
  {
    id: "open-session",
    q: "How do I find today's session?",
    a: [
      "Your sessions are on the home screen, on the calendar. Today is highlighted - tap a session to open it.",
      "Nothing there? Your coach hasn't added a session for that day yet.",
    ],
    keywords: "calendar today workout programme home",
  },
  {
    id: "log-sets",
    q: "How do I log my sets?",
    a: [
      "Open the session, type the weight and reps for each set, then tap the ✓ on that set when you've done it.",
      "The grey numbers are what your coach set. Tapping ✓ without typing logs those numbers.",
      "↑ Same copies the set above, so you don't have to type it again.",
    ],
    keywords: "weight reps tick done record enter kg",
  },
  {
    id: "saving",
    q: "Is my workout saved? What if I lose signal?",
    a: [
      "Everything saves as you go - there's no save button.",
      "With bad signal in the gym, your sets are kept on your phone and sent as soon as you're back online. Just keep logging.",
    ],
    keywords: "save lost offline signal wifi internet data",
  },
  {
    id: "finish",
    q: "How do I finish a session?",
    a: [
      "Tick every set done, then at the bottom of the session rate how hard it felt (1-10). That's it - you're finished.",
      "You can also add a note for your coach at the bottom of the session.",
    ],
    keywords: "complete end rpe effort rate hard",
  },
  {
    id: "rest-timer",
    q: "How does the rest timer work?",
    a: [
      "If your coach set a rest time, there's a Start Rest Timer button on the exercise. Tap it after a set and it counts down.",
    ],
    keywords: "timer rest countdown break",
  },
  {
    id: "history",
    q: "How do I see what I lifted last time, or my best?",
    a: [
      "Tap History on an exercise to see past sessions and your PB for it.",
      "The quick weight buttons on an exercise are based on what you lifted last time.",
    ],
    keywords: "last time previous pb personal best record progress",
  },
  {
    id: "swap",
    q: "Can I swap or skip an exercise?",
    a: [
      "Tap Swap on the exercise to pick an alternative, or skip it for this session. Your coach can see what you changed.",
      "Not sure if you should? Ask your coach first.",
    ],
    keywords: "change replace skip equipment busy injury",
  },
  {
    id: "notes",
    q: "How do I leave a note for my coach?",
    a: [
      "Tap Note on an exercise to comment on that exercise, or use Your Notes at the bottom of the session for the whole session.",
    ],
    keywords: "comment feedback message note",
  },
  {
    id: "checkin",
    q: "My session is locked - what do I do?",
    a: [
      "Your coach wants a quick check-in first. Tap Check in now, answer the questions, and the session unlocks.",
      "The first time, you'll be asked whether you agree to share your check-ins with your coach. If you say no, the session unlocks anyway.",
      "To change your mind later, or delete check-ins you've already sent, go to Menu → Settings → Check-ins.",
    ],
    keywords: "locked lock check-in checkin wellness questions consent agree share stop delete withdraw",
  },
  {
    id: "notifications",
    q: "How do I turn on reminders and notifications?",
    a: [
      "Menu → Settings → turn on notifications, then choose which ones you want and what time your morning reminder comes.",
      "On iPhone you first need to add the app to your home screen (see below) - iPhones only send notifications to apps on the home screen.",
    ],
    keywords: "push reminder alert notify morning",
  },
  {
    id: "home-screen",
    q: "How do I add the app to my home screen?",
    a: [
      "iPhone: open your link in Safari, tap the Share button (square with an arrow), then Add to Home Screen.",
      "Android: open your link in Chrome, tap ⋮ (top right), then Add to Home screen or Install app.",
    ],
    keywords: "install icon app shortcut iphone android safari chrome",
  },
  {
    id: "lost-link",
    q: "I've lost my link - how do I get back in?",
    a: [
      "Your link is personal to you - ask your coach to send it again. Don't share it with anyone else.",
    ],
    keywords: "link login password access lost new phone",
  },
  {
    id: "reports",
    q: "Where are my reports?",
    a: [
      "Menu → Reports shows any training or testing reports your coach has shared with you.",
      "If your coach has turned it on, you can also tap Request a report there.",
    ],
    keywords: "report progress testing results pdf",
  },
  {
    id: "messages",
    q: "How do I message my coach?",
    a: [
      "Menu → Community → Coach tab, if your coach has messaging turned on. Or use Message my coach at the bottom of this page.",
    ],
    keywords: "message chat coach contact talk",
  },
  {
    id: "privacy",
    q: "Who can see my results?",
    a: [
      "Your coach (and other coaches at your club) can see everything you log. Other athletes in your club only see what's on the Community feed, like PBs, and anything you post in a group chat.",
      "Nobody outside your club can see your information.",
      "Menu → Settings lets you hide your PBs from the feed, or only show your first name.",
      "If you're under 18, your PBs start hidden from the feed. You can choose to show them in Menu → Settings.",
    ],
    keywords: "privacy hide name feed community see who under 18",
  },
  {
    id: "my-information",
    q: "What information is kept about me?",
    a: [
      "What you log (sessions, weights, PBs, test results, goals), messages, and your check-ins if you agreed to share them. Your coach adds your name and things like your date of birth.",
      "It's used to coach you, nothing else: it isn't sold, used for adverts, or used to train AI.",
      "Want a copy, something corrected, or everything deleted? Ask your coach - they can do it. Under 18? A parent or guardian can ask for you.",
      "The full privacy policy is at visbuild.co.uk/privacy.",
    ],
    keywords: "privacy data information delete copy gdpr kept stored personal parent",
  },
  {
    id: "upsetting",
    q: "Someone posted something upsetting",
    a: [
      "Tell your coach straight away - use Message my coach below, or tell them in person. Coaches can remove messages and comments.",
      "If you're worried about your safety, talk to a parent, guardian or another adult you trust.",
    ],
    keywords: "upsetting bullying rude mean report abuse unsafe worried message comment",
  },
];

/** Answers matching every word typed (question, answer or keywords), question matches first. */
export function searchAthleteHelp(query: string): AthleteHelpItem[] {
  const words = query.toLowerCase().split(/\s+/).filter((w) => w.length > 1);
  if (!words.length) return ATHLETE_HELP;
  const inTitle = (h: AthleteHelpItem) => words.every((w) => h.q.toLowerCase().includes(w));
  return ATHLETE_HELP.filter((h) => {
    const hay = `${h.q} ${h.a.join(" ")} ${h.keywords ?? ""}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  }).sort((a, b) => Number(inTitle(b)) - Number(inTitle(a))); // question matches first
}
