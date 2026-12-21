const {
  createAudioPlayer,
  createAudioResource,
  AudioPlayerStatus,
  NoSubscriberBehavior,
  StreamType
} = require('@discordjs/voice');
const { spawn } = require('child_process');
const path = require('path');
const ffmpegPath = require('ffmpeg-static');
const {
  attachAudioPlayer,
  getVoiceConnection,
  isVoiceReady
} = require('./voiceStay');

const ytdlpBinary = path.join(
  process.cwd(),
  'node_modules',
  'yt-dlp-exec',
  'bin',
  process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp'
);

const player = createAudioPlayer({
  behaviors: {
    noSubscriber: NoSubscriberBehavior.Play
  }
});

attachAudioPlayer(player);

const queue = [];
let currentTrack = null;
let activeChannel = null;
let activeFfmpeg = null;
let activeYtdlp = null;
let playingSince = 0;

function killActiveProcesses() {
  if (activeYtdlp && !activeYtdlp.killed) {
    activeYtdlp.kill('SIGKILL');
    activeYtdlp = null;
  }
  if (activeFfmpeg && !activeFfmpeg.killed) {
    activeFfmpeg.kill('SIGKILL');
    activeFfmpeg = null;
  }
}

function spawnPcmFfmpeg(inputArgs) {
  const ffmpeg = spawn(ffmpegPath, [
    ...inputArgs,
    '-analyzeduration', '0',
    '-loglevel', 'warning',
    '-f', 's16le',
    '-ar', '48000',
    '-ac', '2',
    'pipe:1'
  ]);

  activeFfmpeg = ffmpeg;

  ffmpeg.stderr.on('data', (chunk) => {
    const msg = chunk.toString().trim();
    if (msg) console.error('[ffmpeg stderr]:', msg);
  });

  ffmpeg.on('error', (err) => {
    console.error('[ffmpeg spawn error]:', err);
  });

  ffmpeg.on('close', (code, signal) => {
    if (code && code !== 0 && signal !== 'SIGKILL') {
      console.error(`[ffmpeg exited]: code=${code} signal=${signal}`);
    }
  });

  return ffmpeg.stdout;
}

function createToneFfmpegStream(seconds = 8) {
  killActiveProcesses();
  return spawnPcmFfmpeg([
    '-f', 'lavfi',
    '-i', `sine=frequency=440:duration=${seconds}`
  ]);
}

function createDirectUrlFfmpegStream(inputUrl) {
  killActiveProcesses();
  return spawnPcmFfmpeg([
    '-reconnect', '1',
    '-reconnect_streamed', '1',
    '-reconnect_delay_max', '5',
    '-user_agent', 'Mozilla/5.0',
    '-i', inputUrl
  ]);
}

function createYtdlpPipeStream(target) {
  killActiveProcesses();

  const ytdlp = spawn(ytdlpBinary, [
    target,
    '-f', 'bestaudio/best',
    '--no-playlist',
    '--no-check-certificates',
    '-o', '-',
    '--quiet',
    '--no-warnings'
  ]);

  activeYtdlp = ytdlp;

  ytdlp.stderr.on('data', (chunk) => {
    const msg = chunk.toString().trim();
    if (msg) console.error('[yt-dlp stderr]:', msg);
  });

  ytdlp.on('error', (err) => {
    console.error('[yt-dlp spawn error]:', err);
  });

  ytdlp.on('close', (code, signal) => {
    if (code && code !== 0 && signal !== 'SIGKILL') {
      console.error(`[yt-dlp exited]: code=${code} signal=${signal}`);
    }
  });

  const ffmpeg = spawn(ffmpegPath, [
    '-i', 'pipe:0',
    '-analyzeduration', '0',
    '-loglevel', 'warning',
    '-f', 's16le',
    '-ar', '48000',
    '-ac', '2',
    'pipe:1'
  ]);

  activeFfmpeg = ffmpeg;

  ytdlp.stdout.on('error', (err) => {
    console.error('[yt-dlp stdout error]:', err);
  });

  ytdlp.stdout.pipe(ffmpeg.stdin);

  ffmpeg.stdin.on('error', () => {
    // Ignore EPIPE when ffmpeg closes early
  });

  ffmpeg.stderr.on('data', (chunk) => {
    const msg = chunk.toString().trim();
    if (msg) console.error('[ffmpeg stderr]:', msg);
  });

  ffmpeg.on('error', (err) => {
    console.error('[ffmpeg spawn error]:', err);
  });

  ffmpeg.on('close', (code, signal) => {
    if (code && code !== 0 && signal !== 'SIGKILL') {
      console.error(`[ffmpeg exited]: code=${code} signal=${signal}`);
    }
  });

  return ffmpeg.stdout;
}

async function playNext() {
  if (queue.length === 0) {
    currentTrack = null;
    killActiveProcesses();
    player.stop();
    return;
  }

  currentTrack = queue.shift();
  console.log(`[Music] Starting: ${currentTrack.title}`);

  try {
    const connection = getVoiceConnection();
    if (!connection) {
      throw new Error('Bot is not connected to voice channel 1409163859939557429.');
    }

    if (!isVoiceReady()) {
      console.log('[Music] Waiting for voice connection to become READY...');
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }

    let pcmStream;
    if (currentTrack.isToneTest) {
      pcmStream = createToneFfmpegStream(8);
    } else if (currentTrack.isDirectAudio) {
      pcmStream = createDirectUrlFfmpegStream(currentTrack.url);
    } else {
      const target = currentTrack.url || `scsearch1:${currentTrack.searchQuery}`;
      pcmStream = createYtdlpPipeStream(target);
    }

    const resource = createAudioResource(pcmStream, {
      inputType: StreamType.Raw,
      inlineVolume: true
    });

    resource.volume?.setVolume(1.0);
    attachAudioPlayer(player);
    player.play(resource);

    if (activeChannel) {
      activeChannel.send(`Now playing: **${currentTrack.title}**`).catch(() => {});
    }
  } catch (err) {
    console.error('[Music Stream Error]:', err);
    if (activeChannel) {
      activeChannel.send(`Failed to play **${currentTrack.title}**: \`${err.message.slice(0, 200)}\``).catch(() => {});
    }
    currentTrack = null;
    await playNext();
  }
}

player.on(AudioPlayerStatus.Playing, () => {
  playingSince = Date.now();
  console.log('[AudioPlayer] State: PLAYING audio packets to VC');
});

player.on(AudioPlayerStatus.Idle, () => {
  const durationMs = playingSince ? Date.now() - playingSince : 0;
  playingSince = 0;
  console.log(`[AudioPlayer] State: IDLE (played for ${durationMs}ms)`);
  playNext();
});

player.on('error', (err) => {
  console.error('[AudioPlayer Error]:', err);
  if (activeChannel && currentTrack) {
    activeChannel.send(`Playback error on **${currentTrack.title}**: \`${err.message.slice(0, 180)}\``).catch(() => {});
  }
  playNext();
});

async function enqueueSong(query, requestedBy, textChannel = null) {
  if (textChannel) activeChannel = textChannel;
  const trimmed = query.trim();

  if (trimmed.toLowerCase() === 'testtone') {
    const track = {
      title: 'Test Audio Tone (440Hz)',
      url: null,
      searchQuery: 'testtone',
      requestedBy,
      isDirectAudio: false,
      isToneTest: true
    };
    queue.push(track);
    if (!currentTrack) await playNext();
    return track;
  }

  if (/^https?:\/\/.+\.(mp3|ogg|wav|m4a|flac)(\?.*)?$/i.test(trimmed)) {
    const track = {
      title: trimmed.split('/').pop().split('?')[0],
      url: trimmed,
      searchQuery: trimmed,
      requestedBy,
      isDirectAudio: true,
      isToneTest: false
    };
    queue.push(track);
    if (!currentTrack) await playNext();
    return track;
  }

  if (/^https?:\/\/(m\.|on\.)?soundcloud\.com\//i.test(trimmed)) {
    const track = {
      title: trimmed,
      url: trimmed,
      searchQuery: trimmed,
      requestedBy,
      isDirectAudio: false,
      isToneTest: false
    };
    queue.push(track);
    if (!currentTrack) await playNext();
    return track;
  }

  const track = {
    title: `SoundCloud: ${trimmed}`,
    url: null,
    searchQuery: trimmed,
    requestedBy,
    isDirectAudio: false,
    isToneTest: false
  };

  queue.push(track);
  if (!currentTrack) await playNext();
  return track;
}

function skipSong() {
  if (!currentTrack) return null;
  const skipped = currentTrack.title;
  killActiveProcesses();
  player.stop(true);
  return skipped;
}

function stopMusic() {
  queue.length = 0;
  currentTrack = null;
  killActiveProcesses();
  player.stop(true);
}

function getQueueStatus() {
  return {
    current: currentTrack,
    upcoming: [...queue]
  };
}

module.exports = { enqueueSong, skipSong, stopMusic, getQueueStatus };
