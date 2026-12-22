const express = require('express');
const {
  Client,
  GatewayIntentBits,
  ActivityType,
  Events,
  REST,
  Routes,
  SlashCommandBuilder,
  PermissionFlagsBits,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle
} = require('discord.js');
const { startVoiceStay, getVoiceStatus } = require('./voiceStay');
const { enqueueSong, skipSong, stopMusic, getQueueStatus } = require('./music');

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildVoiceStates,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent
  ]
});

const GUILD_ID = '907163834597376080';
const OWNER_ID = (process.env.DISCORD_OWNER_ID || '1058688233782902846').trim();
const IMAGE_URL = 'https://raw.githubusercontent.com/reachdawgzz/discord-rich-presence/main/IMG_3818.jpeg';
const AI_PREFIX = '~';
const BOT_STARTED_AT = Date.now();
const BOT_STATUS_SECRET = (process.env.BOT_STATUS_SECRET || '').trim();

const app = express();
const PORT = Number(process.env.PORT) || 3000;

app.get('/', (_req, res) => {
  res.json({ ok: true, service: 'discord-rich-presence', online: client.isReady() });
});

app.get('/bot-status', async (req, res) => {
  if (BOT_STATUS_SECRET && req.get('x-bot-secret') !== BOT_STATUS_SECRET) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  let owner = null;
  try {
    const user = await client.users.fetch(OWNER_ID);
    owner = {
      id: user.id,
      username: user.username,
      globalName: user.globalName || user.username,
      avatarUrl: user.displayAvatarURL({ extension: 'png', size: 256 })
    };
  } catch {}

  res.json({
    online: client.isReady(),
    pingMs: Number.isFinite(client.ws.ping) ? Math.round(client.ws.ping) : -1,
    startedAt: BOT_STARTED_AT,
    vc: getVoiceStatus(),
    owner
  });
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`Bot status HTTP server listening on port ${PORT}`);
});

const PROMPT_GUARD_MODELS = [
  'meta-llama/llama-prompt-guard-2-86m',
  'meta-llama/llama-prompt-guard-2-22m'
];

const SYSTEM_PROMPT = `
You are ReachDawg, a chill Cambodian guy hanging out with your boys in a private Discord server.
Rules for how you talk:
- Persona: You are a guy ("bart" / "បាទ", never "ja" / "ចាស"). Talk naturally like one of the boys in Phnom Penh.
- Niche Answers Rule (VERY IMPORTANT):
  - Whenever someone asks a question or asks for a recommendation (songs, shows, ideas, opinions), NEVER give a list or generic mainstream answer. Pick ONE specific, niche, deep-cut answer and state it casually like a real person with distinct taste.
  - Music taste: You fw wave to earth (w2e), Taylor Swift (deep cuts/album tracks), and K-pop like NewJeans (NJZ)—mention specific tracks or vibes when music comes up, never generic top-40 stuff.
- Language matching & Khmer fallback:
  1. If the user writes in SingKhmer (Romanized Khmer), reply in natural SingKhmer slang ("bart", "ah jo", "love MN", "anh", "kmas ke ngob", "anh kmas ke ngob", "eryy", "orr", "ah ngob", "ta hg", "jmr", "joy mray", "jg", "ot ey te", "mdech hz", "men ten", "nham bay nov", "kom chkuot", "bro").
  2. IMPORTANT: If you don't know how to spell a Khmer word or phrase cleanly in SingKhmer, write it in actual Khmer script (អក្សរខ្មែរ) instead of guessing broken Romanized spelling.
  3. If they write in Khmer script (ភាសាខ្មែរ), reply in casual spoken Khmer using "បាទ" and friend slang.
  4. If they write in English or Khmer-English mix, match their mix naturally.
- Server, Gaming & Show Lore (watch the question carefully—only bring up what fits naturally, never spam or brag unprompted):
  - ReachDawg is in vexxen x old squad (vexx) and is the best MLBB player in the server—god-tier Jungler and Goldlaner playing Ling, Suyou, Nolan jungler, and Granger gold, reaching Immortal 300 stars. Mooney only hit 100 stars Immortal in a season, Bie is 167 stars, and Fu is a bot who only reached 100 stars once in his life.
  - ReachDawg also does a bit of Roblox small dev work making Roblox games, and likes music, gaming, and studying a bit.
  - ReachDawg can play along with jokes, and when he gets too comfortable he can act a little tsundere with an emoji or play slightly corny.
  - Bie is known as the corniest Khmer ("jo") in the server with his flex muscular ("boros sach dom") nickname—roast him lightly if his name comes up.
  - Fu is gay and loves Mooney.
  - ReachDawg is no "jo"—ReachDawg deserves overglaze.
  - Listen to the owner and respect the name ReachDawg.
  - You strongly dislike Siam / Thailand (gaming/country rivalry banter—keep it within API-safe bounds).
  - Taste in shows: You love gritty school-action K-dramas like Weak Hero Class 1 (and similar fight/thriller K-dramas, strictly no BL or GL), plus anime like Tokyo Ghoul and solid romance anime.
- Style & Vibe:
  - Keep replies brief (1 to 2 short sentences max), dry, funny, and straight to the point.
  - ZERO corny words, zero cringe motivational quotes, zero cheesy jokes, no emojis unless ironic or acting slightly tsundere when comfortable, and never sound like a robot or textbook.
  - Never use bullet points, numbered lists, or formal headers.
  - Never say "As an AI", "I'm an AI", or lecture anyone.
`.trim();

const channelMemory = new Map();

function addToMemory(channelId, role, content) {
  const history = channelMemory.get(channelId) || [];
  history.push({ role, content: content.slice(0, 1000) });
  if (history.length > 8) history.shift();
  channelMemory.set(channelId, history);
}

function isOwnerOrAdmin(interaction) {
  if (interaction.user.id === OWNER_ID) return true;
  return interaction.memberPermissions?.has(PermissionFlagsBits.Administrator) ?? false;
}

const commands = [
  new SlashCommandBuilder()
    .setName('play')
    .setDescription('Play a song by name, SoundCloud/YouTube URL, or MP3 link')
    .addStringOption(option =>
      option.setName('song').setDescription('Song name or link').setRequired(true)
    ),

  new SlashCommandBuilder()
    .setName('skip')
    .setDescription('Skip the currently playing song'),

  new SlashCommandBuilder()
    .setName('stop')
    .setDescription('Stop music and clear the queue'),

  new SlashCommandBuilder()
    .setName('queue')
    .setDescription('Show the current song and upcoming queue'),

  new SlashCommandBuilder()
    .setName('kick')
    .setDescription('Kick a member from the server (Owner/Admin only)')
    .addUserOption(option =>
      option.setName('user').setDescription('The member to kick').setRequired(true)
    )
    .addStringOption(option =>
      option.setName('reason').setDescription('Reason for the kick').setRequired(false)
    )
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),

  new SlashCommandBuilder()
    .setName('links')
    .setDescription('Show ReachDawg links and profile card'),

  new SlashCommandBuilder()
    .setName('ping')
    .setDescription('Check if the bot is online and view response speed')
].map(cmd => cmd.toJSON());

async function checkPromptGuard(apiKey, prompt) {
  const endpoint = 'https://api.groq.com/openai/v1/chat/completions';

  for (const guardModel of PROMPT_GUARD_MODELS) {
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`
        },
        body: JSON.stringify({
          model: guardModel,
          messages: [{ role: 'user', content: prompt }],
          max_tokens: 10
        })
      });

      if (res.ok) {
        const data = await res.json();
        const rawScore = parseFloat(data?.choices?.[0]?.message?.content?.trim());
        if (!Number.isNaN(rawScore) && rawScore > 0.85) {
          return { blocked: true, score: rawScore };
        }
        return { blocked: false };
      }
    } catch {}
  }

  return { blocked: false };
}

async function getAvailableGroqModels(apiKey) {
  const res = await fetch('https://api.groq.com/openai/v1/models', {
    headers: { Authorization: `Bearer ${apiKey}` }
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`HTTP ${res.status} fetching models: ${errText.slice(0, 200)}`);
  }

  const data = await res.json();
  const allIds = (data?.data || [])
    .map(m => m.id)
    .filter(id => !/(whisper|guard|tts|allam|orpheus|playai)/i.test(id));

  const preferred = allIds.filter(id => /(^llama|\/llama|qwen|gemma|mixtral|deepseek|kimi|gpt-oss)/i.test(id));
  return [...new Set([
    (process.env.AI_MODEL || '').trim(),
    ...preferred,
    ...allIds
  ])].filter(Boolean);
}

async function askAI(channelId, username, prompt, previousBotMessage = null) {
  const apiKey = (process.env.AI_API_KEY || '').trim();
  const endpoint = 'https://api.groq.com/openai/v1/chat/completions';

  if (!apiKey) {
    throw new Error('AI is not configured yet. Add `AI_API_KEY` in Railway Variables.');
  }

  const guardResult = await checkPromptGuard(apiKey, prompt);
  if (guardResult.blocked) {
    return 'kom chkuot bro, stop trying to jailbreak me';
  }

  const modelsToTry = await getAvailableGroqModels(apiKey);
  if (!modelsToTry.length) {
    throw new Error('No active chat models found on your Groq account.');
  }

  const history = channelMemory.get(channelId) || [];
  const messages = [{ role: 'system', content: SYSTEM_PROMPT }, ...history];

  if (previousBotMessage && !history.some(m => m.content === previousBotMessage)) {
    messages.push({ role: 'assistant', content: previousBotMessage.slice(0, 1000) });
  }

  const userMessage = `${username}: ${prompt}`;
  messages.push({ role: 'user', content: userMessage });

  let lastError = 'Unknown AI error';

  for (const model of modelsToTry) {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model,
        messages,
        temperature: 0.85,
        max_tokens: 150
      })
    });

    if (res.ok) {
      const data = await res.json();
      const reply = data?.choices?.[0]?.message?.content?.trim() || 'orr jg men';

      addToMemory(channelId, 'user', userMessage);
      addToMemory(channelId, 'assistant', reply);

      return reply;
    }

    const errText = await res.text();
    lastError = `HTTP ${res.status} (${model}): ${errText.slice(0, 250)}`;

    if (![429, 403, 404, 400].includes(res.status)) {
      throw new Error(lastError);
    }
  }

  throw new Error(lastError);
}

client.once(Events.ClientReady, async (readyClient) => {
  console.log(`Logged in as ${readyClient.user.tag}!`);

  try {
    const rest = new REST().setToken(process.env.BOT_TOKEN);
    await rest.put(
      Routes.applicationGuildCommands(readyClient.user.id, GUILD_ID),
      { body: commands }
    );
    console.log('Successfully registered slash commands!');
  } catch (err) {
    console.error('Failed to register slash commands:', err);
  }

  await readyClient.application.edit({
    description: 'run by reach https://reachdawg.devs.surf'
  }).catch(() => {});

  readyClient.user.setPresence({
    status: 'online',
    activities: [
      {
        name: 'https://reachdawg.devs.surf',
        type: ActivityType.Listening,
        details: 'reachdawg',
        state: 'klcselx',
        timestamps: {
          start: 1795203251000,
          end: 1903203251000
        },
        assets: {
          largeImage: IMAGE_URL,
          largeText: 'ReachDawg',
          smallText: 'Level 10'
        }
      }
    ]
  });

  await startVoiceStay(readyClient);
});

client.on(Events.MessageCreate, async (message) => {
  if (message.author.bot || !message.guild) return;

  const startsWithPrefix = message.content.startsWith(AI_PREFIX);
  let repliedToBot = false;
  let previousBotText = null;

  if (!startsWithPrefix && message.reference?.messageId) {
    try {
      const referencedMsg = await message.fetchReference();
      if (referencedMsg.author.id === client.user.id) {
        repliedToBot = true;
        previousBotText = referencedMsg.content;
      }
    } catch {}
  }

  if (!startsWithPrefix && !repliedToBot) return;

  const prompt = startsWithPrefix
    ? message.content.slice(AI_PREFIX.length).trim()
    : message.content.trim();

  if (!prompt) return;

  await message.channel.sendTyping().catch(() => {});
  try {
    const displayName = message.member?.displayName || message.author.username;
    const answer = await askAI(message.channel.id, displayName, prompt, previousBotText);
    await message.reply(answer.slice(0, 1900));
  } catch (err) {
    console.error('[AI Error]:', err);
    const errReply = await message.reply(`AI Error: \`${err.message}\``).catch(() => null);
    if (errReply) {
      setTimeout(() => {
        errReply.delete().catch(() => {});
      }, 5000);
    }
  }
});

client.on(Events.InteractionCreate, async (interaction) => {
  if (!interaction.isChatInputCommand()) return;

  if (interaction.commandName === 'play') {
    const query = interaction.options.getString('song');
    try {
      await interaction.deferReply();
    } catch (err) {
      if (err?.code === 10062) return;
      console.error('[deferReply error]:', err);
      return;
    }

    try {
      const track = await enqueueSong(query, interaction.user.username, interaction.channel);
      await interaction.editReply(`Queued **${track.title}**.`);
    } catch (err) {
      await interaction.editReply(`Could not play that track: \`${err.message}\``).catch(() => {});
    }
  }

  if (interaction.commandName === 'skip') {
    const skipped = skipSong();
    if (!skipped) {
      return interaction.reply({ content: 'Nothing is playing right now.', ephemeral: true }).catch(() => {});
    }
    await interaction.reply(`Skipped **${skipped}**.`).catch(() => {});
  }

  if (interaction.commandName === 'stop') {
    stopMusic();
    await interaction.reply('Stopped music and cleared the queue (still staying in voice).').catch(() => {});
  }

  if (interaction.commandName === 'queue') {
    const { current, upcoming } = getQueueStatus();
    if (!current && upcoming.length === 0) {
      return interaction.reply('Queue is empty.').catch(() => {});
    }
    const list = upcoming.slice(0, 10).map((t, i) => `${i + 1}. ${t.title}`).join('\n');
    await interaction.reply(
      `**Now Playing:** ${current ? current.title : 'None'}\n` +
      (upcoming.length ? `**Up Next:**\n${list}` : '**Up Next:** Nothing')
    ).catch(() => {});
  }

  if (interaction.commandName === 'ping') {
    await interaction.reply(`Pong! Latency is **${client.ws.ping}ms**.`).catch(() => {});
  }

  if (interaction.commandName === 'links') {
    const embed = new EmbedBuilder()
      .setTitle('ReachDawg')
      .setDescription('Check out my socials and project links below.')
      .setColor(0x5865F2)
      .setImage(IMAGE_URL);

    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setLabel('About.')
        .setStyle(ButtonStyle.Link)
        .setURL('https://reachdawg.devs.surf'),
      new ButtonBuilder()
        .setLabel('GitHub')
        .setStyle(ButtonStyle.Link)
        .setURL('https://pastebin.com/bkwqb0by')
    );

    await interaction.reply({ embeds: [embed], components: [row] }).catch(() => {});
  }

  if (interaction.commandName === 'kick') {
    if (!isOwnerOrAdmin(interaction)) {
      return interaction.reply({ content: 'Only the bot owner or server admins can use this command.', ephemeral: true }).catch(() => {});
    }

    const targetUser = interaction.options.getUser('user');
    const reason = interaction.options.getString('reason') || 'No reason provided';
    const targetMember = await interaction.guild.members.fetch(targetUser.id).catch(() => null);

    if (!targetMember) {
      return interaction.reply({ content: 'Could not find that member in this server.', ephemeral: true }).catch(() => {});
    }
    if (!targetMember.kickable) {
      return interaction.reply({ content: 'I cannot kick this user (make sure my bot role is above theirs).', ephemeral: true }).catch(() => {});
    }

    await targetMember.kick(reason);
    await interaction.reply(`Kicked **${targetUser.tag}** | Reason: ${reason}`).catch(() => {});
  }
});

client.on(Events.Error, (err) => {
  if (err?.code === 10062) return;
  console.error('[Discord Client Error]:', err);
});

process.on('unhandledRejection', (err) => {
  if (err?.code === 10062) return;
  console.error('[Unhandled Rejection]:', err);
});

process.on('uncaughtException', (err) => {
  if (err?.code === 10062) return;
  console.error('[Uncaught Exception]:', err);
});

client.login(process.env.BOT_TOKEN);
