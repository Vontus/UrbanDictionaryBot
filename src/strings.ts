export default {
  help: "Yo! I’m your go-to for English slang. Just type something here or try inline mode. Let’s decode the lingo! 😎",
  noResults:
    "¯\\_(ツ)_/¯\nNo love for <b>{0}</b> yet. Looks like a slang mystery!",
  noResultsShort: "Nope, no hits ¯\\_(ツ)_/¯",
  arabicResponse:
    "Sorry, this bot only speaks English slang.\nمتأسفم، این ربات فقط به زبان انگلیسی کار می‌کند.",
  unexpectedError:
    "Oops! Something went sideways while handling your request. Try again, maybe?",
  unexpectedErrorShort: "Uh-oh, something broke!",
  definitionTooLong:
    'Whoa, this definition is <b>too legendary</b> to fit here. Check it out on <a href="{0}">Urban Dictionary</a>!',
  apiDown:
    "Looks like Urban Dictionary is taking a nap, or something went wrong with your request. Try again later!",
  apiDownShort: "Urban Dictionary is out of service, oops!",

  commands: {
    start: {
      default:
        "Ready to dive into slang? Just type your word or expression. Let’s go!",
      badArgument:
        "Hmm, that doesn’t look like a proper word or expression. Wanna try again?",
    },
    about:
      'Bot powered by @Vontus.\n\nCheck out the <a href="https://github.com/Vontus/UrbanDictionaryBot">source code</a> here.',
    // Keep it up to date with the admin commands in UdBot.
    admin: [
      "🛠 <b>Admin commands</b>",
      "",
      "📖 <b>Word of the day</b>",
      "/review – approve or reject the pending words (private chat only)",
      "/news – choose a word about a current topic for the next post (private chat only)",
      "/queue – what is coming, with buttons to change or withdraw a word",
      "/wotd – preview the next word, without posting it",
      "<code>/wotd ch</code> – ⚠️ post it to the channel now",
      "<code>/wotd CHAT_ID</code> – send it to another chat",
      "",
      "📊 <b>Stats</b>",
      "/stats – today, with buttons for other days and periods",
      "<code>/stats 2026-12-31</code> – a given day",
      "<code>/stats week</code>, <code>month</code> or <code>year</code> – the last 7, 30 or 365 days",
      "",
      "ℹ️ <b>Help</b>",
      "/admin – this list",
    ].join("\n"),
    stats: {
      formats: "YYYY-MM-DD, week, month or year",
      wrongFormat:
        "Uh-oh, {0} doesn’t fit the format. Use {1} instead!",
      onlyAdmin: "Only the bot admin can use these buttons.",
    },
  },
};
