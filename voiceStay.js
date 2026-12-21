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

async function startVoiceStay(client) {
  const connect = async () => {
    isReady = false;
    try {
      const guild = await client.guilds.fetch(GUILD_ID);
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
          connection.destroy();
          setTimeout(connect, 3000);
        }
      });

      connection.on(VoiceConnectionStatus.Destroyed, () => {
        isReady = false;
      });

      console.log(`Connected to voice channel ${VOICE_CHANNEL_ID}`);
    } catch (err) {
      isReady = false;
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
  attachAudioPlayer
};
