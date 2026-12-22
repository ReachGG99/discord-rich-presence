const fs = require('fs');
const path = require('path');
const {
  joinVoiceChannel,
  VoiceConnectionStatus,
  entersState
} = require('@discordjs/voice');
const { Events } = require('discord.js');

const GUILD_ID = '907163834597376080';
const VOICE_CHANNEL_ID = '1409163859939557429';
const STATS_FILE = path.join(__dirname, 'vc-stats.json');

let activeConnection = null;
let activePlayer = null;
let isReady = false;
let currentChannelId = null;
let vcChannelName = null;
let sessionStartedAt = null;
let lastFlushAt = null;
let stateListenerAttached = false;
let flushInterval = null;

let stats = { totalsMs: {} };

function loadStats() {
  try {
    if (fs.existsSync(STATS_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(STATS_FILE, 'utf8'));
      if (parsed && typeof parsed.totalsMs === 'object') {
        stats.totalsMs = parsed.totalsMs;
      }
    }
  } catch {}
}

function saveStats() {
  try {
    fs.writeFileSync(STATS_FILE, JSON.stringify(stats, null, 2));
  } catch {}
}

function commitElapsed() {
  if (!currentChannelId || !lastFlushAt || !isReady) return;
  const now = Date.now();
  const delta = Math.max(0, now - lastFlushAt);
  stats.totalsMs[currentChannelId] = (stats.totalsMs[currentChannelId] || 0) + delta;
  lastFlushAt = now;
}

function getVoiceStatus() {
  commitElapsed();
  const connected = Boolean(activeConnection && isReady && currentChannelId);
  const totalMs = currentChannelId ? (stats.totalsMs[currentChannelId] || 0) : 0;
  return {
    connected,
    channelId: currentChannelId,
    channelName: connected ? vcChannelName : null,
    joinedAt: connected ? sessionStartedAt : null,
    totalMs,
    syncedAt: Date.now()
  };
}

function attachVoiceStateListener(client) {
  if (stateListenerAttached) return;
  stateListenerAttached = true;
  loadStats();

  flushInterval = setInterval(() => {
    commitElapsed();
    saveStats();
  }, 15_000);
  flushInterval.unref?.();

  const onExit = () => {
    commitElapsed();
    saveStats();
  };
  process.on('SIGINT', onExit);
  process.on('SIGTERM', onExit);

  client.on(Events.VoiceStateUpdate, (oldState, newState) => {
    if (!client.user || newState.id !== client.user.id) return;
    if (newState.guild?.id !== GUILD_ID) return;

    commitElapsed();
    saveStats();

    if (newState.channelId) {
      const changed = currentChannelId !== newState.channelId;
      currentChannelId = newState.channelId;
      vcChannelName = newState.channel?.name || vcChannelName || newState.channelId;
      lastFlushAt = Date.now();
      if (changed || !sessionStartedAt) sessionStartedAt = Date.now();
    } else {
      currentChannelId = null;
      vcChannelName = null;
      sessionStartedAt = null;
      lastFlushAt = null;
    }
  });
}

async function startVoiceStay(client) {
  attachVoiceStateListener(client);

  const connect = async () => {
    isReady = false;
    try {
      const guild = await client.guilds.fetch(GUILD_ID);
      const channel = await guild.channels.fetch(VOICE_CHANNEL_ID).catch(() => null);

      const connection = joinVoiceChannel({
        channelId: VOICE_CHANNEL_ID,
        guildId: guild.id,
        adapterCreator: guild.voiceAdapterCreator,
        selfDeaf: false,
        selfMute: false
      });

      activeConnection = connection;
      if (activePlayer) connection.subscribe(activePlayer);

      connection.on(VoiceConnectionStatus.Ready, async () => {
        isReady = true;
        const freshGuild = await client.guilds.fetch(GUILD_ID).catch(() => guild);
        const me = await freshGuild.members.fetch(client.user.id).catch(() => null);
        const liveVc = me?.voice?.channel || channel;

        currentChannelId = liveVc?.id || VOICE_CHANNEL_ID;
        vcChannelName = liveVc?.name || VOICE_CHANNEL_ID;
        const now = Date.now();
        if (!sessionStartedAt) sessionStartedAt = now;
        lastFlushAt = now;

        if (activePlayer) connection.subscribe(activePlayer);
        saveStats();
      });

      connection.on(VoiceConnectionStatus.Disconnected, async () => {
        commitElapsed();
        saveStats();
        isReady = false;
        try {
          await Promise.race([
            entersState(connection, VoiceConnectionStatus.Signalling, 5000),
            entersState(connection, VoiceConnectionStatus.Connecting, 5000)
          ]);
        } catch {
          sessionStartedAt = null;
          lastFlushAt = null;
          connection.destroy();
          setTimeout(connect, 3000);
        }
      });

      connection.on(VoiceConnectionStatus.Destroyed, () => {
        commitElapsed();
        saveStats();
        isReady = false;
        sessionStartedAt = null;
        lastFlushAt = null;
      });
    } catch {
      isReady = false;
      setTimeout(connect, 5000);
    }
  };

  await connect();
}

module.exports = {
  startVoiceStay,
  getVoiceConnection: () => activeConnection,
  isVoiceReady: () => Boolean(activeConnection && isReady && currentChannelId),
  attachAudioPlayer: (player) => {
    activePlayer = player;
    if (activeConnection && activePlayer) activeConnection.subscribe(activePlayer);
  },
  getVoiceStatus
};
