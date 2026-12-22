const {
  joinVoiceChannel,
  VoiceConnectionStatus,
  entersState
} = require('@discordjs/voice');
const { Events } = require('discord.js');

const GUILD_ID = '907163834597376080';
const VOICE_CHANNEL_ID = '1409163859939557429';

let activeConnection = null;
let activePlayer = null;
let isReady = false;
let vcJoinedAt = null;
let currentChannelId = null;
let vcChannelName = null;
let stateListenerAttached = false;

function getVoiceConnection() {
  return activeConnection;
}

function isVoiceReady() {
  return Boolean(activeConnection && isReady && currentChannelId);
}

function attachAudioPlayer(player) {
  activePlayer = player;
  if (activeConnection && activePlayer) {
    activeConnection.subscribe(activePlayer);
  }
}

function syncFromGuildMember(guild, botUserId) {
  const me = guild?.members?.cache?.get(botUserId);
  const voiceChannel = me?.voice?.channel || null;

  if (voiceChannel) {
    const changed = currentChannelId !== voiceChannel.id;
    currentChannelId = voiceChannel.id;
    vcChannelName = voiceChannel.name;
    if (changed || !vcJoinedAt) {
      vcJoinedAt = Date.now();
    }
  } else {
    currentChannelId = null;
    vcChannelName = null;
    vcJoinedAt = null;
  }
}

function getVoiceStatus() {
  const connected = Boolean(activeConnection && isReady && currentChannelId);
  return {
    connected,
    channelId: currentChannelId,
    channelName: connected ? vcChannelName : null,
    joinedAt: connected ? vcJoinedAt : null
  };
}

function attachVoiceStateListener(client) {
  if (stateListenerAttached) return;
  stateListenerAttached = true;

  client.on(Events.VoiceStateUpdate, (oldState, newState) => {
    if (!client.user || newState.id !== client.user.id) return;
    if (newState.guild?.id !== GUILD_ID) return;

    if (newState.channelId) {
      const channelChanged = oldState.channelId !== newState.channelId;
      currentChannelId = newState.channelId;
      vcChannelName = newState.channel?.name || vcChannelName || newState.channelId;
      if (channelChanged || !vcJoinedAt) {
        vcJoinedAt = Date.now();
      }
    } else {
      currentChannelId = null;
      vcChannelName = null;
      vcJoinedAt = null;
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
      if (activePlayer) {
        connection.subscribe(activePlayer);
      }

      connection.on(VoiceConnectionStatus.Ready, async () => {
        isReady = true;
        const freshGuild = await client.guilds.fetch(GUILD_ID).catch(() => guild);
        await freshGuild.members.fetch(client.user.id).catch(() => null);
        syncFromGuildMember(freshGuild, client.user.id);

        if (!currentChannelId) {
          currentChannelId = VOICE_CHANNEL_ID;
          vcChannelName = channel?.name || VOICE_CHANNEL_ID;
          if (!vcJoinedAt) vcJoinedAt = Date.now();
        }
        if (activePlayer) {
          connection.subscribe(activePlayer);
        }
        console.log(`Voice connection READY in channel ${currentChannelId} (${vcChannelName})`);
      });

      connection.on(VoiceConnectionStatus.Disconnected, async () => {
        isReady = false;
        try {
          await Promise.race([
            entersState(connection, VoiceConnectionStatus.Signalling, 5000),
            entersState(connection, VoiceConnectionStatus.Connecting, 5000)
          ]);
        } catch {
          vcJoinedAt = null;
          currentChannelId = null;
          vcChannelName = null;
          connection.destroy();
          setTimeout(connect, 3000);
        }
      });

      connection.on(VoiceConnectionStatus.Destroyed, () => {
        isReady = false;
        vcJoinedAt = null;
        currentChannelId = null;
        vcChannelName = null;
      });
    } catch (err) {
      isReady = false;
      vcJoinedAt = null;
      currentChannelId = null;
      vcChannelName = null;
      console.error('Voice connection failed, retrying in 5s:', err);
      setTimeout(connect, 5000);
    }
  };

  await connect();
}

module.exports = {
  startVoiceStay,
  getVoiceConnection,
  isVoiceReady,
  attachAudioPlayer,
  getVoiceStatus
};
