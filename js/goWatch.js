const video = document.getElementById('videoPlayer');
const statusEl = document.getElementById('status');
let myName = '';

let ignorePlay = false;
let ignorePause = false;
let ignoreSeek = false;

// YouTube
let ytPlayer = null;
let ytDuration = 0;
let ytSeeking = false;
let ytProgressInterval = null;

// Видео-контролы
let videoProgressInterval = null;
let videoWasPlayingBeforeSeek = false;

// Вспомогательные переменные для сворачивания контролов YouTube
let hideControlsTimer = null;
let controlsVisible = true;

// сообщение в плеере
const actionToasts = document.querySelectorAll('.actionToast');
let actionToastTimer = null;

// ========== Универсальный контроллер плеера ==========
const Player = {
    _mode: 'video',   // 'video' или 'youtube'

    setMode(mode) {
        this._mode = mode;
        window.currentMode = mode;
    },
    getMode() {
        return this._mode;
    },

    play() {
        if (this._mode === 'video') {
            if (!video.src) return;
            video.play().catch(() => {});
        } else if (this._mode === 'youtube' && ytPlayer && ytPlayer.playVideo) {
            if (ytPlayer.getPlayerState() !== YT.PlayerState.PLAYING) {
                ytPlayer.playVideo();
            }
        }
    },

    pause() {
        if (this._mode === 'video') {
            video.pause();
        } else if (this._mode === 'youtube' && ytPlayer && ytPlayer.pauseVideo) {
            ytPlayer.pauseVideo();
        }
    },
    togglePlay() {
        if (this._mode === 'video') {
            video.paused ? video.play() : video.pause();
        } else if (this._mode === 'youtube' && ytPlayer) {
            ytPlayer.getPlayerState() === YT.PlayerState.PLAYING ?
                ytPlayer.pauseVideo() : ytPlayer.playVideo();
        }
    },
    seek(time) {
        if (this._mode === 'video') {
            video.currentTime = time;
        } else if (this._mode === 'youtube' && ytPlayer && ytPlayer.seekTo) {
            ytPlayer.seekTo(time, true);
        }
    },

    getCurrentTime() {
        if (this._mode === 'video') return video.currentTime;
        if (this._mode === 'youtube' && ytPlayer && ytPlayer.getCurrentTime) {
            return ytPlayer.getCurrentTime();
        }
        return 0;
    },

    getDuration() {
        if (this._mode === 'video') return video.duration || 0;
        if (this._mode === 'youtube') return ytDuration;
        return 0;
    },

    setVolume(vol) {
        if (this._mode === 'youtube' && ytPlayer) ytPlayer.setVolume(vol);
    },

    setQuality(level) {
        if (this._mode === 'youtube' && ytPlayer) ytPlayer.setPlaybackQuality(level);
    },

    setPlaybackRate(rate) {
        if (this._mode === 'video') video.playbackRate = rate;
    }
};

let currentMode = 'video';

// ========== Функции сброса интерфейса ==========
function resetVideoUI() {
    document.getElementById('vidPlayBtn').innerHTML = '▶️';
    const seekBar = document.getElementById('vidSeekBar');
    seekBar.value = 0;
    seekBar.style.setProperty('--seek-progress', '0%');
    seekBar.style.setProperty('--seek-buffered', '0%');
    document.getElementById('vidTime').innerHTML = '0:00 / 0:00';
    stopVideoProgress();
    statusEl.innerHTML = '';
    document.getElementById('vidVolume').style.setProperty('--volume-progress', '100%');
}

function resetYoutubeUI() {
    document.getElementById('ytPlayBtn').innerHTML = '▶️ Play';
    const seekBar = document.getElementById('ytSeekBar');
    seekBar.value = 0;
    document.getElementById('ytTime').innerHTML = '0:00 / 0:00';
    stopYTProgress();
    statusEl.innerHTML = '';
}

// ========== WebSocket ==========
const protocol = window.location.protocol === 'https:' ? 'wss' : 'ws';
const ws = new WebSocket(protocol + '://' + window.location.host + '/ws');

ws.onmessage = function(event) {
    var data = JSON.parse(event.data);

    ignorePlay  = (data.type === 'play');
    ignorePause = (data.type === 'pause');
    ignoreSeek  = (data.type === 'seek');

    let prevTime = Player.getCurrentTime();

    switch (data.type) {
        case 'load':
            if (data.source === 'youtube') {
                switchToYouTube();
                loadYouTubeById(data.url);
            } else {
                switchToVideo();
                doLoadVideo(data.url);
            }
            break;
        case 'play':
            Player.play();
            break;
        case 'pause':
            Player.pause();
            break;
        case 'seek':
            if (Player.getMode() === 'youtube') ytSeeking = true;
            Player.seek(data.time);
            break;
        case 'sync_response':
            if (data.url) {
                let correctedTime = data.time;
                if (!data.paused) {
                    const elapsed = (Date.now() - data.timestamp) / 1000;
                    if (elapsed > 0) correctedTime += elapsed;
                }

                const applySync = () => {
                    ignoreSeek = true;
                    ignorePlay = true;
                    ignorePause = true;
                    Player.seek(correctedTime);
                    if (data.paused) Player.pause();
                    else Player.play();
                    setTimeout(() => {
                        ignoreSeek = false;
                        ignorePlay = false;
                        ignorePause = false;
                    }, 500);
                };
                
                let needLoad = false;
                if (Player.getMode() === 'video') {
                    needLoad = (video.src !== data.url && !video.src.endsWith(data.url));
                } else if (Player.getMode() === 'youtube') {
                    needLoad = true;
                }

                if (needLoad) {
                    if (data.url.startsWith('http')) {
                        switchToVideo();
                        doLoadVideo(data.url);
                        video.addEventListener('loadedmetadata', applySync, { once: true });
                    } else {
                        switchToYouTube();
                        loadYouTubeById(data.url);
                        setTimeout(applySync, 2000);
                    }
                } else {
                    applySync();
                }
            } else {
                console.log('В комнате ещё нет видео');
            }
            break;
    }

    if (data.viewers) {
        updateViewersPanel(data.viewers);
    }

    if (data.actor) {
        showActionNotification(data, prevTime);
    }
};

function showActionNotification(data, prevTime) {
    if (!actionToasts.length) return;
    let icon, name = data.actor;
    let iconLeft = false;
    switch (data.type) {
        case 'load': icon = '📺'; break;
        case 'play': icon = '▶️'; break;
        case 'pause': icon = '⏸️'; break;
        case 'seek':
            if (prevTime !== undefined && data.time < prevTime) {
                icon = '⏪';
                iconLeft = true;
            } else {
                icon = '⏩';
            }
            break;
        default: return;
    }
    let html;
    if (iconLeft) {
        html = `<span class="action-icon">${icon}</span><span class="action-name">${name}</span>`;
    } else {
        html = `<span class="action-name">${name}</span><span class="action-icon">${icon}</span>`;
    }
    actionToasts.forEach(toast => {
        toast.innerHTML = html;
        toast.classList.add('visible');
    });
    clearTimeout(actionToastTimer);
    actionToastTimer = setTimeout(() => {
        actionToasts.forEach(toast => toast.classList.remove('visible'));
    }, 4500);
}

setInterval(() => {
    if (ws.readyState === WebSocket.OPEN) {
        let currentTime = 0;
        let paused = true;
        
        if (Player.getMode() === 'video') {
            currentTime = video.currentTime;
            paused = video.paused;
        } else if (Player.getMode() === 'youtube' && ytPlayer) {
            currentTime = ytPlayer.getCurrentTime() || 0;
            paused = (ytPlayer.getPlayerState() !== YT.PlayerState.PLAYING);
        }
        
        ws.send(JSON.stringify({ 
            type: 'updateViewer', 
            time: currentTime, 
            paused: paused 
        }));
    }
}, 20000);

function sendToServer(data) {
    if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify(data));
    }
}

// ========== Вход ==========
function joinRoom() {
    const name = document.getElementById('nameInput').value.trim();
    myName = name;

    document.getElementById('welcome').style.display = 'none';
    document.getElementById('main').style.display = 'flex';

    const trySend = () => {
        if (ws.readyState === WebSocket.OPEN) {
            sendToServer({ type: 'join', name: myName });
        } else {
            setTimeout(trySend, 100);
        }
    };
    trySend();
}

document.getElementById('nameInput').addEventListener('keypress', (e) => {
    if (e.key === 'Enter') joinRoom();
});

// ========== Загрузка видео ==========
function loadVideo() {
    const url = document.getElementById('urlInput').value.trim();
    if (!url) return;

    const ytMatch = url.match(/(?:v=|\/)([a-zA-Z0-9_-]{11})/);
    const isYouTube = ytMatch && (url.includes('youtube.com') || url.includes('youtu.be'));

    if (isYouTube) {
        switchToYouTube();
        sendToServer({ type: 'load', url: ytMatch[1], source: 'youtube' });
        loadYouTubeById(ytMatch[1]);
    } else {
        switchToVideo();
        sendToServer({ type: 'load', url: url, source: 'video' });
        doLoadVideo(url);
    }
}

function destroyYouTube() {
    if (ytPlayer) {
        if (ytPlayer.stopVideo) ytPlayer.stopVideo();
        if (ytPlayer.destroy) ytPlayer.destroy();
        ytPlayer = null;
    }
    stopYTProgress();
    ytDuration = 0;
    document.getElementById('ytControls').style.display = 'none';
    document.getElementById('youtubeWrapper').style.display = 'none';
    document.getElementById('ytOverlay').style.display = 'none';
}

function switchToVideo() {
    if (Player.getMode() === 'youtube') destroyYouTube();
    Player.setMode('video');
    currentMode = 'video';
    document.getElementById('videoPlaceholder').classList.add('hidden');
    document.getElementById('videoWrapper').style.display = 'block';
    document.getElementById('youtubeWrapper').style.display = 'none';
    document.getElementById('ytOverlay').style.display = 'none';
    document.getElementById('ytControls').style.display = 'none';
}

function switchToYouTube() {
    video.src = '';
    stopVideoProgress();
    Player.setMode('youtube');
    currentMode = 'youtube';
    document.getElementById('videoPlaceholder').classList.add('hidden');
    document.getElementById('videoWrapper').style.display = 'none';
    document.getElementById('youtubeWrapper').style.display = 'block';
    document.getElementById('ytOverlay').style.display = 'block';
    
    var ytControls = document.getElementById('ytControls');
    ytControls.style.display = 'flex';
    ytControls.style.width = '100%';
}

// ========== Обычное видео ==========
function doLoadVideo(url) {
    resetVideoUI();
    video.src = '';
    statusEl.innerHTML = '⏳ Загружаем...';

    video.playbackRate = 1;
    document.getElementById('vidSpeed').value = 1;

    video.addEventListener('loadedmetadata', function() {
        document.getElementById('vidSeekBar').max = Math.floor(video.duration);
        statusEl.innerHTML = '✅ Готово';
    });

    // Для .m3u8 проверяем поддержку браузером
    if (url.includes('.m3u8')) {
        const canPlayHLS = video.canPlayType('application/vnd.apple.mpegurl');
        if (!canPlayHLS) {
            statusEl.innerHTML = '❌ Ваш браузер не поддерживает HLS-видео. Попробуйте другой браузер (Edge, Яндекс, Safari) или используйте прямую ссылку .mp4.';
            return;
        }
    }

    // Загружаем напрямую
    video.src = url;
    video.load();
    document.getElementById('vidQuality').style.display = 'none';
}

// ========== YouTube ==========
function loadYouTubeById(id) {
    resetYoutubeUI();
    if (ytPlayer && ytPlayer.loadVideoById) {
        ytPlayer.loadVideoById(id);
        return;
    }
    ytPlayer = new YT.Player('ytPlayer', {
        height: '100%',
        width: '100%',
        videoId: id,
        playerVars: { controls: 0, rel: 0 },
        events: {
            onReady: () => {
                ytDuration = ytPlayer.getDuration();
                document.getElementById('ytSeekBar').max = Math.floor(ytDuration);
                statusEl.innerHTML = '✅ Готово';
            },
            onStateChange: onYTStateChange
        }
    });
}

function onYTStateChange(event) {
    if (!ytPlayer) return;
    if (event.data === YT.PlayerState.PLAYING) {
        document.getElementById('ytPlayBtn').innerHTML = '⏸️ Pause';
        if (ignorePlay) { ignorePlay = false; return; }
        if (ytSeeking) return;
        if (document.hidden) return;
        sendToServer({ type: 'play', time: Player.getCurrentTime() });
        startYTProgress();
    }
    if (event.data === YT.PlayerState.PAUSED) {
        document.getElementById('ytPlayBtn').innerHTML = '▶️ Play';
        if (ignorePause) { ignorePause = false; return; }
        if (ytSeeking) { ytSeeking = false; return; }
        if (document.hidden) return;
        sendToServer({ type: 'pause', time: Player.getCurrentTime() });
        stopYTProgress();
    }
}

// ========== Общие функции управления (для HTML-кнопок) ==========
function togglePlay() {
    Player.togglePlay();
    if (document.fullscreenElement) {
        clearTimeout(hideControlsTimer);
        hideControlsTimer = setTimeout(hideControls, 3000);
    }
}

function onSeek(value) {
    if (Player.getMode() !== 'youtube') return;
    let time = parseFloat(value);
    ytSeeking = true;
    Player.seek(time);
    sendToServer({ type: 'seek', time: time });
}

function setVolume(value) {
    Player.setVolume(parseInt(value));
}

function setQuality(level) {
    Player.setQuality(level);
}

function toggleFullscreen() {
    const wrapper = document.getElementById('youtubeWrapper');
    const controls = document.getElementById('ytControls');
    if (!wrapper) return;

    if (document.fullscreenElement) {
        document.exitFullscreen();
    } else {
        wrapper.appendChild(controls);
        controls.style.position = 'absolute';
        controls.style.bottom = '0';
        controls.style.left = '0';
        controls.style.right = '0';
        controls.style.maxWidth = '100%';
        controls.style.margin = '0';
        controls.style.padding = '15px 20px';
        controls.style.background = 'linear-gradient(transparent, rgba(0,0,0,0.8))';
        controls.style.zIndex = '10';
        wrapper.requestFullscreen();
    }
}

// ========== Функции для обычного видео (HTML-кнопки) ==========
function toggleVideoPlay() {
    Player.togglePlay();
}

function onVideoSeek(value) {
    video.currentTime = parseFloat(value);
}

function onVideoVolume(value) {
    video.volume = parseInt(value) / 100;
    document.getElementById('vidVolume').style.setProperty('--volume-progress', value + '%');
}
function onVideoSpeed(value) {
    Player.setPlaybackRate(parseFloat(value));
}

function onVideoQuality(value) {
    // Заглушка: качество не управляется для обычного видео
}

function toggleVideoFullscreen() {
    const wrapper = document.getElementById('videoWrapper');
    if (document.fullscreenElement) {
        document.exitFullscreen();
    } else {
        wrapper.requestFullscreen();
    }
}

// ========== Прогресс-бары и время ==========
function startVideoProgress() {
    stopVideoProgress();
    updateVideoSeekBar();
    videoProgressInterval = setInterval(updateVideoSeekBar, 1000);
}

function updateVideoSeekBar() {
    if (!video || !video.duration) return;
    document.getElementById('vidSeekBar').value = Math.floor(video.currentTime);

    const progressPercent = (video.currentTime / video.duration) * 100;
    let bufferedPercent = 0;
    if (video.buffered && video.buffered.length > 0) {
        const bufferedEnd = video.buffered.end(video.buffered.length - 1);
        bufferedPercent = (bufferedEnd / video.duration) * 100;
    }

    const seekBar = document.getElementById('vidSeekBar');
    seekBar.style.setProperty('--seek-progress', progressPercent + '%');
    seekBar.style.setProperty('--seek-buffered', bufferedPercent + '%');

    document.getElementById('vidTime').innerHTML =
        formatTime(video.currentTime) + ' / ' + formatTime(video.duration);
}

function stopVideoProgress() {
    clearInterval(videoProgressInterval);
}

function startYTProgress() {
    stopYTProgress();
    if (!ytPlayer) return;
    ytProgressInterval = setInterval(() => {
        if (!ytPlayer || !ytPlayer.getCurrentTime) return;
        document.getElementById('ytSeekBar').value = Math.floor(ytPlayer.getCurrentTime());
        document.getElementById('ytTime').innerHTML =
            formatTime(ytPlayer.getCurrentTime()) + ' / ' + formatTime(ytDuration);
    }, 1000);
}

function stopYTProgress() {
    clearInterval(ytProgressInterval);
}

function formatTime(sec) {
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return m + ':' + s.toString().padStart(2, '0');
}

// ========== Управление видимостью YouTube-контролов ==========
function showControls() {
    const controls = document.getElementById('ytControls');
    if (!controls) return;
    controls.classList.remove('hidden-controls');
    controlsVisible = true;
    clearTimeout(hideControlsTimer);
    hideControlsTimer = setTimeout(hideControls, 3000);
}

function hideControls() {
    if (!document.fullscreenElement) return;
    const controls = document.getElementById('ytControls');
    if (!controls) return;
    controls.classList.add('hidden-controls');
    controlsVisible = false;
}

// Убираем закругление в полноэкранном режиме и возвращаем обратно
document.addEventListener('fullscreenchange', () => {
    const videoWrapper = document.getElementById('videoWrapper');
    const youtubeWrapper = document.getElementById('youtubeWrapper');
    
    if (document.fullscreenElement) {
        // Полноэкранный режим: убираем border-radius у того плеера, который активен
        if (videoWrapper && document.fullscreenElement === videoWrapper) {
            videoWrapper.style.borderRadius = '0';
        } else if (youtubeWrapper && document.fullscreenElement === youtubeWrapper) {
            youtubeWrapper.style.borderRadius = '0';
        }
    } else {
        // Выход из fullscreen: возвращаем закругление
        if (videoWrapper) videoWrapper.style.borderRadius = '';
        if (youtubeWrapper) youtubeWrapper.style.borderRadius = '';
    }
});

document.addEventListener('mousemove', () => {
    if (currentMode === 'youtube' && document.fullscreenElement) {
        if (!controlsVisible) showControls();
    }
});

// ========== События обычного видео ==========
video.addEventListener('play', () => {
    document.getElementById('vidPlayBtn').innerHTML = '⏸️';
    startVideoProgress();
    if (ignorePlay) { ignorePlay = false; return; }
    if (videoWasPlayingBeforeSeek) return;
    if (document.hidden) return;
    sendToServer({ type: 'play', time: video.currentTime });
});

video.addEventListener('pause', () => {
    document.getElementById('vidPlayBtn').innerHTML = '▶️';
    stopVideoProgress();
    if (ignorePause) { ignorePause = false; return; }
    if (videoWasPlayingBeforeSeek) return;
    if (document.hidden) return;
    sendToServer({ type: 'pause', time: video.currentTime });
});

video.addEventListener('seeked', () => {
    videoWasPlayingBeforeSeek = false;
    if (ignoreSeek) { ignoreSeek = false; return; }
    sendToServer({ type: 'seek', time: video.currentTime });
});

video.addEventListener('seeking', () => {
    videoWasPlayingBeforeSeek = !video.paused;
});

// ========== Оверлеи (одиночный/двойной клик) ==========
let videoClickTimer = null;
const videoOverlay = document.getElementById('videoOverlay');
if (videoOverlay) {
    videoOverlay.addEventListener('click', function(e) {
        if (currentMode !== 'video') return;
        if (videoClickTimer) {
            clearTimeout(videoClickTimer);
            videoClickTimer = null;
            toggleVideoFullscreen();
            return;
        }
        videoClickTimer = setTimeout(function() {
            videoClickTimer = null;
            if (currentMode === 'video') toggleVideoPlay();
        }, 250);
    });

    videoOverlay.addEventListener('dblclick', function(e) {
        if (currentMode !== 'video') return;
        if (videoClickTimer) {
            clearTimeout(videoClickTimer);
            videoClickTimer = null;
        }
        toggleVideoFullscreen();
    });
}

let ytClickTimer = null;
const ytOverlay = document.getElementById('ytOverlay');
if (ytOverlay) {
    ytOverlay.addEventListener('click', function(e) {
        if (currentMode !== 'youtube') return;
        if (ytClickTimer) {
            clearTimeout(ytClickTimer);
            ytClickTimer = null;
            toggleFullscreen();
            return;
        }
        ytClickTimer = setTimeout(function() {
            ytClickTimer = null;
            if (currentMode === 'youtube') {
                if (document.fullscreenElement && !controlsVisible) {
                    showControls();
                } else {
                    togglePlay();
                }
            }
        }, 250);
    });

    ytOverlay.addEventListener('dblclick', function(e) {
        if (currentMode !== 'youtube') return;
        if (ytClickTimer) {
            clearTimeout(ytClickTimer);
            ytClickTimer = null;
        }
        toggleFullscreen();
    });
}


// ========== Автоскрытие контролов обычного видео ==========
let videoControlsTimer = null;
const videoControlsEl = document.getElementById('videoControls');
const videoWrapperEl = document.getElementById('videoWrapper');

function showVideoControls() {
    if (!videoControlsEl || !videoWrapperEl) return;
    videoControlsEl.style.opacity = '1';
    videoWrapperEl.classList.remove('hide-cursor');
    clearTimeout(videoControlsTimer);
    videoControlsTimer = setTimeout(() => {
        videoControlsEl.style.opacity = '0';
        videoWrapperEl.classList.add('hide-cursor');
    }, 3000);
}

document.addEventListener('mousemove', (e) => {
    if (videoWrapperEl && videoWrapperEl.contains(e.target)) {
        showVideoControls();
    }
});

// ========== Глобальные горячие клавиши ==========
window.addEventListener('keydown', function(event) {
    if (event.code === 'Space') {
        const target = event.target;
        const isTextInput = (target.tagName === 'INPUT' && (target.type === 'text' || target.type === 'search' || target.type === 'url' || target.type === 'password' || target.type === 'email')) ||
                            target.tagName === 'TEXTAREA' ||
                            target.isContentEditable;
        if (isTextInput) return;

        event.preventDefault();
        event.stopPropagation();

        Player.togglePlay();

        if (document.activeElement) document.activeElement.blur();
    }
}, true);

window.addEventListener('keydown', function(event) {
    const target = event.target;
    const isTextInput = (target.tagName === 'INPUT' && (target.type === 'text' || target.type === 'search' || target.type === 'url' || target.type === 'password' || target.type === 'email')) ||
                        target.tagName === 'TEXTAREA' ||
                        target.isContentEditable;
    if (isTextInput) return;

    let delta = 0;
    if (event.code === 'ArrowLeft') delta = -10;
    else if (event.code === 'ArrowRight') delta = 10;
    else return;

    event.preventDefault();
    event.stopPropagation();

    const newTime = Math.max(0, Player.getCurrentTime() + delta);
    Player.seek(newTime);

    if (Player.getMode() === 'youtube') {
        sendToServer({ type: 'seek', time: newTime });
    }

    if (document.activeElement) document.activeElement.blur();
}, true);

// ========== Media Session API ==========
if ('mediaSession' in navigator) {
    navigator.mediaSession.metadata = new MediaMetadata({
        title: 'goWatch',
        artist: 'Совместный просмотр',
        album: '',
        artwork: [
            { src: 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><text y=".9em" font-size="90">🎬</text></svg>', sizes: '96x96', type: 'image/svg+xml' }
        ]
    });

    navigator.mediaSession.setActionHandler('play', function() {
        Player.play();
        if (document.hidden) sendToServer({ type: 'play', time: Player.getCurrentTime() });
    });

    navigator.mediaSession.setActionHandler('pause', function() {
        Player.pause();
        if (document.hidden) sendToServer({ type: 'pause', time: Player.getCurrentTime() });
    });

    navigator.mediaSession.setActionHandler('seekforward', function() {
        const newTime = Math.min(Player.getDuration(), Player.getCurrentTime() + 10);
        Player.seek(newTime);
        sendToServer({ type: 'seek', time: newTime });
    });

    navigator.mediaSession.setActionHandler('seekbackward', function() {
        const newTime = Math.max(0, Player.getCurrentTime() - 10);
        Player.seek(newTime);
        sendToServer({ type: 'seek', time: newTime });
    });
}

document.getElementById('urlInput').addEventListener('keypress', (e) => {
    if (e.key === 'Enter') loadVideo();
});

// ========== Живая панель зрителей (с timestamp) ==========
let viewerStates = [];

function updateViewersPanel(viewers) {
    if (!viewers) return;
    viewerStates = viewers.map(v => ({
        name: v.name,
        time: v.time || 0,
        paused: v.paused,
        alive: v.alive,
        timestamp: v.timestamp || Date.now()
    }));
    renderViewersPanel();
}

function renderViewersPanel() {
    const container = document.getElementById('viewersList');
    if (!container) return;

    if (!viewerStates || viewerStates.length === 0) {
        container.innerHTML = '<div style="padding:8px;color:#999;">Нет зрителей</div>';
        return;
    }

    let html = '';
    viewerStates.forEach(v => {
        let displayTime = v.time;
        if (v.alive && !v.paused && v.timestamp) {
            const elapsed = (Date.now() - v.timestamp) / 1000;
            displayTime = v.time + elapsed;
        }
        const timeStr = formatTime(displayTime);
        
        let statusIcon = '';
        let statusClass = '';
        if (!v.alive) {
            statusIcon = '🔌';
            statusClass = 'status-offline';
        } else if (v.paused) {
            statusIcon = '⏸️';
            statusClass = 'status-paused';
        } else {
            statusIcon = '▶️';
            statusClass = 'status-playing';
        }

        html += `<div class="viewer-item">
                    <div class="viewer-name" title="${v.name}">${v.name}</div>
                    <div class="viewer-time">${timeStr}</div>
                    <div class="viewer-status ${statusClass}">${statusIcon}</div>
                </div>`;
    });
    container.innerHTML = html;
}

setInterval(renderViewersPanel, 1000);

function syncWithRoom() {
    sendToServer({ type: 'sync_request' });
}

// ========== Управление панелями ==========
function toggleLeft() {
    const group = document.getElementById('viewersGroup');
    group.classList.toggle('open');
}

function toggleRight() {
    const container = document.getElementById('notesPanel');
    const btn = container.querySelector('.tab-btn');
    const content = container.querySelector('.panel-content');
    const isOpening = !container.classList.contains('open');

    if (isOpening) {
        const gap = btn.offsetHeight - btn.offsetWidth;
        content.style.marginTop = '-' + (gap) + 'px';
        container.style.width = btn.offsetHeight + 'px';
        container.classList.add('open');
    } else {
        container.classList.remove('open');
        setTimeout(() => {
            container.style.width = '40px';
            content.style.marginTop = '0px';
        }, 1500);
    }
}

// Функция для сворачивания/разворачивания секций (история, статистика)
function toggleCollapse(id) {
    const body = document.getElementById(id);
    const header = body.previousElementSibling;
    if (body.style.display === 'none' || body.style.display === '') {
        body.style.display = 'block';
        header.classList.add('open');
    } else {
        body.style.display = 'none';
        header.classList.remove('open');
    }
}

// Модальное окно для картинки (если используется)
function expandImage() {
    const img = document.getElementById('mapImage');
    const modal = document.getElementById('imageModal');
    const modalImg = document.getElementById('modalImage');
    if (img && modal && modalImg) {
        modalImg.src = img.src;
        modal.style.display = 'flex';
        document.body.style.overflow = 'hidden';
    }
}

function closeModal() {
    const modal = document.getElementById('imageModal');
    if (modal) {
        modal.style.display = 'none';
        document.body.style.overflow = '';
    }
}

const seekBar = document.getElementById('vidSeekBar');
const seekTooltip = document.getElementById('seekTooltip');

function updateSeekTooltip(e) {
    if (!video.duration) return;
    const seekRect = seekBar.getBoundingClientRect();
    const parentRect = seekBar.parentNode.getBoundingClientRect();
    const x = e.clientX - seekRect.left;
    const ratio = Math.min(Math.max(x / seekRect.width, 0), 1);
    const time = ratio * video.duration;

    seekTooltip.textContent = formatTime(time);
    seekTooltip.style.left = (seekRect.left - parentRect.left + x) + 'px';
    seekTooltip.style.opacity = 1;
}

seekBar.addEventListener('mousemove', updateSeekTooltip);
seekBar.addEventListener('mouseenter', () => seekTooltip.style.opacity = 1);
seekBar.addEventListener('mouseleave', () => seekTooltip.style.opacity = 0);