const {
  joinVoiceChannel,
  VoiceConnectionStatus,
  entersState
} = require('@discordjs/voice');

const GUILD_ID = '907163834597376080';
const VOICE_CHANNEL_ID = '1409163859939557429';

let activeConnection = null;
let activePlayer = null;
let isReady = false;
let vcJoinedAt = null;
let vcChannelName = VOICE_CHANNEL_ID;

function getVoiceConnection() {
  return activeConnection;
}

function isVoiceReady() {
  return Boolean(activeConnection && isReady);
}

function attachAudioPlayer(player) {
  activePlayer = player;
  if (activeConnection && activePlayer) {
    activeConnection.subscribe(activePlayer);
  }
}

function getVoiceStatus() {
  return {
    connected: Boolean(activeConnection && isReady),
    channelId: VOICE_CHANNEL_ID,
    channelName: vcChannelName,
    joinedAt: isReady ? vcJoinedAt : null
  };
}

async function startVoiceStay(client) {
  const connect = async () => {
    isReady = false;
    try {
      const guild = await client.guilds.fetch(GUILD_ID);
      const channel = await guild.channels.fetch(VOICE_CHANNEL_ID).catch(() => null);
      if (channel?.name) vcChannelName = channel.name;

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

      connection.on(VoiceConnectionStatus.Ready, () => {
        isReady = true;
        if (!vcJoinedAt) vcJoinedAt = Date.now();
        if (activePlayer) {
          connection.subscribe(activePlayer);
        }
        console.log(`Voice connection READY in channel ${VOICE_CHANNEL_ID}`);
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
          connection.destroy();
          setTimeout(connect, 3000);
        }
      });

      connection.on(VoiceConnectionStatus.Destroyed, () => {
        isReady = false;
        vcJoinedAt = null;
      });

      console.log(`Connected to voice channel ${VOICE_CHANNEL_ID}`);
    } catch (err) {
      isReady = false;
      vcJoinedAt = null;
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
