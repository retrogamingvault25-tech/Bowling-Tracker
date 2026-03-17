// =====================================================================
// SECTION 1: STATE
// =====================================================================
const state = {
  view: 'home',
  currentPlayerId: null,
  currentGame: null,          // live GameSession
  historyOpenId: null,        // which game row is expanded
  historyPlayerId: null,      // which player's history to show
  leaderboardSort: 'high',    // 'high' | 'avg' | 'games'
};

// =====================================================================
// SECTION 2: STORAGE LAYER
// =====================================================================
function loadPlayers() {
  try { return JSON.parse(localStorage.getItem('bowling_players')) || []; }
  catch { return []; }
}
function savePlayers(players) {
  localStorage.setItem('bowling_players', JSON.stringify(players));
}
function loadGames() {
  try { return JSON.parse(localStorage.getItem('bowling_games')) || []; }
  catch { return []; }
}
function saveGames(games) {
  localStorage.setItem('bowling_games', JSON.stringify(games));
}
function getPlayerGames(playerId) {
  return loadGames().filter(g => g.playerId === playerId)
    .sort((a, b) => new Date(b.date) - new Date(a.date));
}
function saveGame(game) {
  const games = loadGames();
  const idx = games.findIndex(g => g.id === game.id);
  if (idx >= 0) games[idx] = game; else games.push(game);
  saveGames(games);
}
function deleteGame(gameId) {
  saveGames(loadGames().filter(g => g.id !== gameId));
}
function createPlayer(name) {
  const players = loadPlayers();
  const player = { id: 'p_' + Date.now(), name: name.trim(), createdAt: new Date().toISOString() };
  players.push(player);
  savePlayers(players);
  return player;
}
function deletePlayer(playerId) {
  savePlayers(loadPlayers().filter(p => p.id !== playerId));
  saveGames(loadGames().filter(g => g.playerId !== playerId));
}

// =====================================================================
// SECTION 3: SCORING ENGINE
// =====================================================================

/**
 * Parse a flat rolls array into 10 frame objects.
 * Each frame: { startIndex, rolls[], isStrike, isSpare }
 */
function getFrameBoundaries(rolls) {
  const frames = [];
  let i = 0;
  for (let f = 0; f < 10; f++) {
    // If no more rolls, all remaining frames are empty/pending
    if (i >= rolls.length) {
      for (let rem = f; rem < 10; rem++) {
        frames.push({ startIndex: i, rolls: [], isEmpty: true, isTenth: rem === 9 });
      }
      break;
    }
    if (f === 9) {
      // 10th frame: grab up to 3 remaining rolls
      frames.push({
        startIndex: i,
        rolls: rolls.slice(i, i + 3),
        isTenth: true
      });
      break;
    }
    if (rolls[i] === 10) {
      frames.push({ startIndex: i, rolls: [10], isStrike: true });
      i += 1;
    } else {
      const r1 = rolls[i];
      const r2 = rolls[i + 1];
      const isSpare = r2 !== undefined && r1 + r2 === 10;
      frames.push({ startIndex: i, rolls: r2 !== undefined ? [r1, r2] : [r1], isSpare });
      i += (r2 !== undefined ? 2 : 1);
    }
  }
  return frames;
}

/**
 * Calculate running cumulative totals for each frame.
 * Returns array of 10 values; null = not yet scoreable.
 */
function calculateScores(rolls) {
  const frames = getFrameBoundaries(rolls);
  const totals = new Array(10).fill(null);
  let cumulative = 0;

  for (let f = 0; f < frames.length; f++) {
    const frame = frames[f];
    if (frame.isEmpty) break;

    if (frame.isTenth) {
      if (frame.rolls.length === 0) break;
      // Need all earned rolls present before scoring
      const needsThird = frame.rolls[0] === 10 || (frame.rolls[0] + (frame.rolls[1] ?? 0)) === 10;
      if (needsThird && frame.rolls.length < 3) { totals[f] = null; break; }
      if (!needsThird && frame.rolls.length < 2) { totals[f] = null; break; }
      cumulative += frame.rolls.reduce((a, b) => a + b, 0);
      totals[f] = cumulative;
      break;
    }

    const i = frame.startIndex;
    if (frame.isStrike) {
      const b1 = rolls[i + 1];
      const b2 = rolls[i + 2];
      if (b1 === undefined || b2 === undefined) { totals[f] = null; break; }
      cumulative += 10 + b1 + b2;
      totals[f] = cumulative;
    } else if (frame.isSpare) {
      const b1 = rolls[i + 2];
      if (b1 === undefined) { totals[f] = null; break; }
      cumulative += 10 + b1;
      totals[f] = cumulative;
    } else {
      if (frame.rolls.length < 2) { totals[f] = null; break; }
      cumulative += frame.rolls[0] + frame.rolls[1];
      totals[f] = cumulative;
    }
  }
  return totals;
}

/** Returns true when the game is completely over. */
function isGameOver(rolls) {
  const frames = getFrameBoundaries(rolls);
  if (frames.length < 10) return false;
  const f10 = frames[9].rolls;
  if (f10.length < 2) return false;
  const needsThird = f10[0] === 10 || (f10[0] + f10[1] === 10);
  return needsThird ? f10.length >= 3 : f10.length >= 2;
}

/**
 * Returns max pins allowed for the next roll.
 * Returns -1 if game is over.
 */
function getMaxNextRoll(rolls) {
  if (isGameOver(rolls)) return -1;
  const frames = getFrameBoundaries(rolls);
  const currentFrameIdx = frames.findIndex(f => f.rolls.length < (f.isTenth ? (needsThirdInTenth(f.rolls) ? 3 : 2) : (f.isStrike ? 1 : 2)));
  if (currentFrameIdx === -1) return -1;
  const frame = frames[currentFrameIdx];

  if (!frame.isTenth) {
    if (frame.rolls.length === 0) return 10;
    return 10 - frame.rolls[0]; // second roll after non-strike
  }

  // 10th frame
  const r = frame.rolls;
  if (r.length === 0) return 10;
  if (r.length === 1) {
    if (r[0] === 10) return 10; // after strike, reset
    return 10 - r[0];
  }
  if (r.length === 2) {
    if (r[0] === 10 && r[1] === 10) return 10; // two strikes
    if (r[0] === 10) return 10 - r[1];          // strike then partial
    // if spare was made
    if (r[0] + r[1] === 10) return 10;
    return -1; // open frame, no 3rd ball
  }
  return -1;
}

/** Which frame are we currently on? (0-indexed) */
function getCurrentFrameIndex(rolls) {
  const frames = getFrameBoundaries(rolls);
  for (let i = 0; i < frames.length; i++) {
    const f = frames[i];
    if (f.isEmpty) return i;
    const maxRolls = f.isTenth ? (needsThirdInTenth(f.rolls) ? 3 : 2) : (f.isStrike ? 1 : 2);
    if (f.rolls.length < maxRolls) return i;
  }
  return 9;
}

function needsThirdInTenth(tenthRolls) {
  if (tenthRolls.length < 2) return true;
  return tenthRolls[0] === 10 || tenthRolls[0] + tenthRolls[1] === 10;
}

/** Simulate best possible outcome from current rolls (all remaining = strikes/max). */
function getBestPossibleScore(rolls) {
  let sim = [...rolls];
  let safety = 0;
  while (!isGameOver(sim) && safety < 30) {
    const maxNext = getMaxNextRoll(sim);
    if (maxNext <= 0) break;
    sim.push(maxNext);
    safety++;
  }
  const totals = calculateScores(sim);
  return totals[9] ?? 0;
}

// =====================================================================
// SECTION 4: STATS ENGINE
// =====================================================================
function getPlayerStats(playerId) {
  const games = getPlayerGames(playerId);
  if (games.length === 0) return { gamesPlayed: 0, averageScore: 0, highScore: 0, lastTenScores: [] };
  const scores = games.map(g => g.finalScore);
  const avg = scores.reduce((a, b) => a + b, 0) / scores.length;
  return {
    gamesPlayed: games.length,
    averageScore: Math.round(avg * 10) / 10,
    highScore: Math.max(...scores),
    lastTenScores: scores.slice(0, 10).reverse(),
  };
}

// =====================================================================
// SECTION 5: GAME SESSION MANAGER
// =====================================================================
function createGameSession(playerId) {
  return { playerId, rolls: [], startedAt: new Date().toISOString() };
}

function recordRoll(session, pins) {
  return { ...session, rolls: [...session.rolls, pins] };
}

function undoRoll(session) {
  if (session.rolls.length === 0) return session;
  return { ...session, rolls: session.rolls.slice(0, -1) };
}

function sessionToGame(session) {
  const rolls = session.rolls;
  const frames = getFrameBoundaries(rolls);
  const totals = calculateScores(rolls);
  const finalScore = totals[9] ?? 0;

  const frameData = frames.map((f, i) => ({
    frameIndex: i,
    rolls: f.rolls,
    isStrike: f.isStrike || false,
    isSpare: f.isSpare || false,
    isTenth: f.isTenth || false,
    runningTotal: totals[i] ?? null,
  }));

  return {
    id: 'g_' + Date.now(),
    playerId: session.playerId,
    date: new Date().toISOString(),
    finalScore,
    rolls,
    frames: frameData,
  };
}

// =====================================================================
// SECTION 6: RENDER HELPERS
// =====================================================================
function formatDate(isoString) {
  const d = new Date(isoString);
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function formatTime(isoString) {
  const d = new Date(isoString);
  return d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
}

function getInitial(name) {
  return (name || '?')[0].toUpperCase();
}

/** Render a roll value as display text */
function rollDisplay(roll, prevRoll, frameIdx, rollIdx, isTenth) {
  if (roll === undefined || roll === null) return '';
  if (!isTenth) {
    if (rollIdx === 0 && roll === 10) return 'X';
    if (rollIdx === 1 && prevRoll + roll === 10) return '/';
    if (roll === 0) return '-';
    return String(roll);
  }
  // 10th frame special display
  if (rollIdx === 0) {
    if (roll === 10) return 'X';
    if (roll === 0) return '-';
    return String(roll);
  }
  if (rollIdx === 1) {
    if (roll === 10) return 'X';
    if (prevRoll !== 10 && prevRoll + roll === 10) return '/';
    if (roll === 0) return '-';
    return String(roll);
  }
  if (rollIdx === 2) {
    if (roll === 10) return 'X';
    // If previous two were a spare (r0+r1=10 and r0!=10), or second was strike
    const r0 = prevRoll; // we pass in r[1] as prevRoll for third
    if (roll === 0) return '-';
    return String(roll);
  }
  return String(roll);
}

/** Render the scorecard HTML (shared between game and result/history views) */
function renderScorecard(rolls) {
  const frames = getFrameBoundaries(rolls);
  const totals = calculateScores(rolls);
  const currentFrameIdx = getCurrentFrameIndex(rolls);

  let html = '<div class="scorecard-wrap"><div class="scorecard">';

  for (let fi = 0; fi < 10; fi++) {
    const frame = frames[fi] || { rolls: [], isEmpty: true, isTenth: fi === 9 };
    const isTenth = fi === 9;
    const isActive = fi === currentFrameIdx && !isGameOver(rolls);
    const total = totals[fi];

    html += `<div class="sc-frame${isTenth ? ' sc-frame--tenth' : ''}">`;
    html += `<div class="sc-frame-label">${fi + 1}</div>`;
    html += `<div class="sc-rolls">`;

    if (isTenth) {
      // 3 roll boxes
      for (let ri = 0; ri < 3; ri++) {
        const roll = frame.rolls[ri];
        let disp = '';
        let cls = '';
        if (roll !== undefined) {
          if (ri === 0) {
            disp = roll === 10 ? 'X' : (roll === 0 ? '-' : String(roll));
            cls = roll === 10 ? 'sc-roll--strike' : '';
          } else if (ri === 1) {
            const r0 = frame.rolls[0];
            if (roll === 10) { disp = 'X'; cls = 'sc-roll--strike'; }
            else if (r0 !== 10 && r0 + roll === 10) { disp = '/'; cls = 'sc-roll--spare'; }
            else { disp = roll === 0 ? '-' : String(roll); }
          } else {
            const r0 = frame.rolls[0], r1 = frame.rolls[1];
            if (roll === 10) { disp = 'X'; cls = 'sc-roll--strike'; }
            else if (r0 === 10 && roll === 10) { disp = 'X'; cls = 'sc-roll--strike'; }
            else if (r1 !== 10 && r0 !== 10 && r1 + roll === 10) { disp = '/'; cls = 'sc-roll--spare'; }
            else if (r0 === 10 && r1 + roll === 10) { disp = '/'; cls = 'sc-roll--spare'; }
            else { disp = roll === 0 ? '-' : String(roll); }
          }
        }
        html += `<div class="sc-roll ${cls}">${disp}</div>`;
      }
    } else {
      // Frames 1-9: 1 or 2 boxes
      if (frame.isStrike) {
        html += `<div class="sc-roll"></div>`;
        html += `<div class="sc-roll sc-roll--strike">X</div>`;
      } else {
        const r0 = frame.rolls[0];
        const r1 = frame.rolls[1];
        const d0 = r0 !== undefined ? (r0 === 0 ? '-' : String(r0)) : '';
        let d1 = '', cls1 = '';
        if (r1 !== undefined) {
          if (r0 + r1 === 10) { d1 = '/'; cls1 = 'sc-roll--spare'; }
          else { d1 = r1 === 0 ? '-' : String(r1); }
        }
        html += `<div class="sc-roll">${d0}</div>`;
        html += `<div class="sc-roll ${cls1}">${d1}</div>`;
      }
    }

    html += `</div>`; // sc-rolls
    html += `<div class="sc-total${isActive ? ' sc-total--active' : ''}">${total !== null ? total : ''}</div>`;
    html += `</div>`; // sc-frame
  }

  html += '</div></div>';
  return html;
}

// =====================================================================
// SECTION 7: VIEW RENDERERS
// =====================================================================

function renderHome() {
  const players = loadPlayers();
  let html = '<div class="home-view view-fade">';
  html += '<h2>Players</h2>';
  html += '<p class="subtitle">Select a player to start bowling</p>';

  if (players.length === 0) {
    html += `<div class="empty-state"><div class="empty-icon">🎳</div><p>No players yet.<br>Add one below to get started!</p></div>`;
  } else {
    html += '<div class="player-list">';
    players.forEach(p => {
      const stats = getPlayerStats(p.id);
      const isSelected = p.id === state.currentPlayerId;
      html += `<div class="player-card${isSelected ? ' selected' : ''}" data-player-id="${p.id}">
        <div class="player-avatar">${getInitial(p.name)}</div>
        <div class="player-info">
          <div class="player-name">${escHtml(p.name)}</div>
          <div class="player-meta">${stats.gamesPlayed} game${stats.gamesPlayed !== 1 ? 's' : ''}${stats.gamesPlayed > 0 ? ' · avg ' + stats.averageScore : ''}</div>
        </div>
        ${stats.gamesPlayed > 0 ? `<div class="player-avg">${stats.highScore}</div>` : ''}
        <div class="player-card-actions">
          <button class="btn-delete" data-delete-player="${p.id}" title="Delete player">&#128465;</button>
        </div>
      </div>`;
    });
    html += '</div>';
  }

  html += `<div class="add-player-form">
    <h3>New Player</h3>
    <div class="input-row">
      <input id="new-player-name" class="text-input" type="text" placeholder="Enter name…" maxlength="20" autocomplete="off">
      <button id="btn-add-player" class="btn-primary">Add</button>
    </div>
    <div id="add-player-error" class="error-msg"></div>
  </div>`;

  if (state.currentPlayerId) {
    const player = loadPlayers().find(p => p.id === state.currentPlayerId);
    if (player) {
      html += `<div class="mt-16">
        <button id="btn-start-game" class="btn-primary btn-large">🎳 Bowl for ${escHtml(player.name)}</button>
      </div>`;
    }
  }

  html += '</div>';
  return html;
}

function renderGame() {
  const session = state.currentGame;
  if (!session) {
    return `<div class="game-view view-fade">
      <div class="empty-state">
        <div class="empty-icon">🎳</div>
        <p>No active game.<br>Go to Home to select a player and start bowling.</p>
      </div>
    </div>`;
  }

  const rolls = session.rolls;
  const maxNext = getMaxNextRoll(rolls);
  const gameOver = isGameOver(rolls);
  const frameIdx = getCurrentFrameIndex(rolls);
  const player = loadPlayers().find(p => p.id === session.playerId);
  const playerName = player ? player.name : 'Unknown';
  const totals = calculateScores(rolls);
  const currentScore = [...totals].reverse().find(t => t !== null) ?? 0;

  let html = `<div class="game-view view-fade">`;
  html += `<div class="game-header">
    <div class="game-player-name">${escHtml(playerName)}</div>
    <div class="game-frame-info">Frame ${Math.min(frameIdx + 1, 10)} · Score: ${currentScore}</div>
  </div>`;

  html += renderScorecard(rolls);

  if (!gameOver) {
    const bestPossible = getBestPossibleScore(rolls);
    html += `<div class="best-possible-bar">
      <span class="bp-label">Best possible</span>
      <span class="bp-score">${bestPossible}</span>
    </div>`;
    html += `<div class="pin-section">
      <div class="pin-section-label">Pins knocked down:</div>
      <div class="pin-buttons">`;
    for (let p = 0; p <= 10; p++) {
      const disabled = p > maxNext;
      const isMax = p === maxNext && maxNext === 10;
      html += `<button class="pin-btn${isMax ? ' pin-btn--max' : ''}" data-pins="${p}" ${disabled ? 'disabled' : ''}>${p}</button>`;
    }
    // 11th slot empty for grid alignment
    html += `</div></div>`;
  } else {
    const finalScore = totals[9] ?? currentScore;
    const isPerfect = finalScore === 300;
    html += `<div class="result-score-card">
      <div class="result-player">${escHtml(playerName)}</div>
      <div class="result-score">${finalScore}</div>
      ${isPerfect ? '<div class="result-badge">PERFECT GAME!</div>' : ''}
    </div>
    <div class="game-actions">
      <button id="btn-save-game" class="btn-primary btn-large">Save Game</button>
      <button id="btn-discard-game" class="btn-secondary btn-large">Discard</button>
    </div>`;
  }

  html += '</div>';
  return html;
}

function renderResult() {
  // Show after saving — redirect to home
  navigate('home');
  return '';
}

function renderHistory() {
  const players = loadPlayers();
  let html = '<div class="history-view view-fade"><h2>History</h2>';

  if (players.length === 0) {
    html += `<div class="empty-state"><div class="empty-icon">📋</div><p>No players yet.<br>Add players on the Home tab.</p></div>`;
    html += '</div>';
    return html;
  }

  // Player picker
  html += '<div class="player-picker">';
  players.forEach(p => {
    const active = p.id === state.historyPlayerId;
    html += `<button class="player-pill${active ? ' active' : ''}" data-history-player="${p.id}">${escHtml(p.name)}</button>`;
  });
  html += '</div>';

  if (!state.historyPlayerId) {
    // Auto-select first player
    state.historyPlayerId = players[0].id;
  }

  const games = getPlayerGames(state.historyPlayerId);

  if (games.length === 0) {
    html += `<div class="empty-state"><div class="empty-icon">🎳</div><p>No games recorded yet.</p></div>`;
  } else {
    html += '<div class="game-history-list">';
    games.forEach(g => {
      const isOpen = state.historyOpenId === g.id;
      html += `<div class="game-history-item">
        <div class="game-history-header" data-toggle-game="${g.id}">
          <div class="game-score">${g.finalScore}</div>
          <div class="game-info">
            <div class="game-date">${formatDate(g.date)}</div>
            <div class="game-meta">${formatTime(g.date)}</div>
          </div>
          <div class="game-chevron${isOpen ? ' open' : ''}">›</div>
        </div>`;
      if (isOpen) {
        html += `<div class="game-detail">
          ${renderScorecard(g.rolls || [])}
          <div class="game-detail-actions">
            <button class="btn-danger" data-delete-game="${g.id}">Delete</button>
          </div>
        </div>`;
      }
      html += '</div>';
    });
    html += '</div>';
  }

  html += '</div>';
  return html;
}

function renderStats() {
  const players = loadPlayers();
  let html = '<div class="stats-view view-fade"><h2>Stats</h2>';

  if (players.length === 0) {
    html += `<div class="empty-state"><div class="empty-icon">📊</div><p>No players yet.</p></div>`;
    html += '</div>';
    return html;
  }

  // Player picker
  if (!state.currentPlayerId) state.currentPlayerId = players[0].id;

  html += '<div class="player-picker">';
  players.forEach(p => {
    const active = p.id === state.currentPlayerId;
    html += `<button class="player-pill${active ? ' active' : ''}" data-stats-player="${p.id}">${escHtml(p.name)}</button>`;
  });
  html += '</div>';

  const stats = getPlayerStats(state.currentPlayerId);

  if (stats.gamesPlayed === 0) {
    html += `<div class="empty-state"><div class="empty-icon">🎳</div><p>No games bowled yet.</p></div>`;
  } else {
    html += `<div class="stat-cards">
      <div class="stat-card">
        <div class="stat-label">Average</div>
        <div class="stat-value">${stats.averageScore}</div>
        <div class="stat-sub">per game</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">High Score</div>
        <div class="stat-value">${stats.highScore}</div>
        <div class="stat-sub">best game</div>
      </div>
      <div class="stat-card wide">
        <div class="stat-label">Games Played</div>
        <div class="stat-value">${stats.gamesPlayed}</div>
      </div>
    </div>`;

    if (stats.lastTenScores.length > 1) {
      const maxScore = Math.max(...stats.lastTenScores, 1);
      html += `<div class="chart-section">
        <h3>Last ${stats.lastTenScores.length} Games</h3>
        <div class="bar-chart">`;
      stats.lastTenScores.forEach((score, i) => {
        const heightPct = Math.max(4, Math.round((score / maxScore) * 76));
        html += `<div class="bar-col">
          <div class="bar" style="height:${heightPct}px"></div>
          <div class="bar-label">${score}</div>
        </div>`;
      });
      html += '</div></div>';
    }
  }

  html += '</div>';
  return html;
}

function renderLeaderboard() {
  const players = loadPlayers();
  let html = '<div class="leaderboard-view view-fade"><h2>Leaderboard</h2>';

  if (players.length === 0) {
    html += `<div class="empty-state"><div class="empty-icon">🏆</div><p>No players yet.<br>Add players on the Home tab.</p></div>`;
    html += '</div>';
    return html;
  }

  // Sort controls
  const sorts = [{ key: 'high', label: 'High Score' }, { key: 'avg', label: 'Average' }, { key: 'games', label: 'Games' }];
  html += '<div class="lb-sort-row">';
  sorts.forEach(s => {
    html += `<button class="lb-sort-btn${state.leaderboardSort === s.key ? ' active' : ''}" data-lb-sort="${s.key}">${s.label}</button>`;
  });
  html += '</div>';

  // Build ranked list
  const ranked = players.map(p => ({ player: p, stats: getPlayerStats(p.id) }));
  if (state.leaderboardSort === 'high') ranked.sort((a, b) => b.stats.highScore - a.stats.highScore);
  else if (state.leaderboardSort === 'avg') ranked.sort((a, b) => b.stats.averageScore - a.stats.averageScore);
  else ranked.sort((a, b) => b.stats.gamesPlayed - a.stats.gamesPlayed);

  const medals = ['🥇', '🥈', '🥉'];

  html += '<div class="lb-list">';
  ranked.forEach(({ player, stats }, idx) => {
    const rank = idx + 1;
    const medal = medals[idx] || `<span class="lb-rank-num">${rank}</span>`;
    const mainVal = state.leaderboardSort === 'high' ? stats.highScore
      : state.leaderboardSort === 'avg' ? stats.averageScore
      : stats.gamesPlayed;
    const mainLabel = state.leaderboardSort === 'high' ? 'High'
      : state.leaderboardSort === 'avg' ? 'Avg'
      : 'Games';
    const noGames = stats.gamesPlayed === 0;

    html += `<div class="lb-row${idx < 3 && !noGames ? ' lb-row--medal' : ''}">
      <div class="lb-medal">${medal}</div>
      <div class="lb-avatar">${getInitial(player.name)}</div>
      <div class="lb-info">
        <div class="lb-name">${escHtml(player.name)}</div>
        <div class="lb-sub">${stats.gamesPlayed} game${stats.gamesPlayed !== 1 ? 's' : ''}${stats.gamesPlayed > 0 ? ' · avg ' + stats.averageScore : ''}</div>
      </div>
      <div class="lb-score-col">
        <div class="lb-score${noGames ? ' lb-score--none' : ''}">${noGames ? '—' : mainVal}</div>
        <div class="lb-score-label">${noGames ? 'No games' : mainLabel}</div>
      </div>
    </div>`;
  });
  html += '</div>';
  html += '</div>';
  return html;
}

// =====================================================================
// SECTION 8: NAVIGATION & RENDER DISPATCH
// =====================================================================
function navigate(viewName, params = {}) {
  Object.assign(state, params);
  state.view = viewName;
  renderApp();
}

function renderApp() {
  const app = document.getElementById('app');
  switch (state.view) {
    case 'home':        app.innerHTML = renderHome();        break;
    case 'game':        app.innerHTML = renderGame();        break;
    case 'history':     app.innerHTML = renderHistory();     break;
    case 'stats':       app.innerHTML = renderStats();       break;
    case 'leaderboard': app.innerHTML = renderLeaderboard(); break;
    default:            app.innerHTML = renderHome();
  }
  updateNav();
  updateHeader();
  bindEvents();
}

function updateNav() {
  document.querySelectorAll('.nav-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.view === state.view);
  });
}

function updateHeader() {
  const titleEl = document.getElementById('header-title');
  const undoBtn = document.getElementById('btn-undo');
  const titles = { home: 'Cursed Strikes', game: 'Active Game', history: 'History', stats: 'Stats', leaderboard: 'Leaderboard' };
  titleEl.textContent = titles[state.view] || 'Bowling Tracker';
  const showUndo = state.view === 'game' && state.currentGame && state.currentGame.rolls.length > 0 && !isGameOver(state.currentGame.rolls);
  undoBtn.classList.toggle('hidden', !showUndo);
}

// =====================================================================
// SECTION 9: EVENT BINDING
// =====================================================================
function bindEvents() {
  // Nav buttons
  document.querySelectorAll('.nav-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const v = btn.dataset.view;
      if (v === 'game' && !state.currentGame) {
        // If no active game, go home
        navigate('home');
      } else {
        navigate(v);
      }
    });
  });

  // Undo button
  const undoBtn = document.getElementById('btn-undo');
  if (undoBtn) {
    undoBtn.addEventListener('click', () => {
      if (state.currentGame) {
        state.currentGame = undoRoll(state.currentGame);
        renderApp();
      }
    });
  }

  // HOME events
  const addBtn = document.getElementById('btn-add-player');
  if (addBtn) {
    const input = document.getElementById('new-player-name');
    const doAdd = () => {
      const name = input.value.trim();
      const errEl = document.getElementById('add-player-error');
      if (!name) { input.classList.add('error'); errEl.textContent = 'Name cannot be empty.'; return; }
      const existing = loadPlayers().map(p => p.name.toLowerCase());
      if (existing.includes(name.toLowerCase())) { input.classList.add('error'); errEl.textContent = 'A player with this name already exists.'; return; }
      const player = createPlayer(name);
      state.currentPlayerId = player.id;
      input.value = '';
      renderApp();
    };
    addBtn.addEventListener('click', doAdd);
    input.addEventListener('keydown', e => { if (e.key === 'Enter') doAdd(); });
    input.addEventListener('input', () => { input.classList.remove('error'); document.getElementById('add-player-error').textContent = ''; });
  }

  // Select player card
  document.querySelectorAll('.player-card').forEach(card => {
    card.addEventListener('click', e => {
      if (e.target.closest('.btn-delete')) return;
      state.currentPlayerId = card.dataset.playerId;
      renderApp();
    });
  });

  // Delete player
  document.querySelectorAll('[data-delete-player]').forEach(btn => {
    btn.addEventListener('click', e => {
      e.stopPropagation();
      const pid = btn.dataset.deletePlayer;
      const player = loadPlayers().find(p => p.id === pid);
      if (!player) return;
      if (!confirm(`Delete ${player.name} and all their games?`)) return;
      deletePlayer(pid);
      if (state.currentPlayerId === pid) state.currentPlayerId = null;
      if (state.currentGame && state.currentGame.playerId === pid) state.currentGame = null;
      renderApp();
    });
  });

  // Start game
  const startBtn = document.getElementById('btn-start-game');
  if (startBtn) {
    startBtn.addEventListener('click', () => {
      if (!state.currentPlayerId) return;
      state.currentGame = createGameSession(state.currentPlayerId);
      navigate('game');
    });
  }

  // GAME events — pin buttons
  document.querySelectorAll('.pin-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const pins = parseInt(btn.dataset.pins, 10);
      state.currentGame = recordRoll(state.currentGame, pins);
      renderApp();
    });
  });

  // Save game
  const saveBtn = document.getElementById('btn-save-game');
  if (saveBtn) {
    saveBtn.addEventListener('click', () => {
      if (!state.currentGame) return;
      const game = sessionToGame(state.currentGame);
      saveGame(game);
      state.currentGame = null;
      navigate('home');
    });
  }

  // Discard game
  const discardBtn = document.getElementById('btn-discard-game');
  if (discardBtn) {
    discardBtn.addEventListener('click', () => {
      if (!confirm('Discard this game? Score will not be saved.')) return;
      state.currentGame = null;
      navigate('home');
    });
  }

  // HISTORY events — player pill
  document.querySelectorAll('[data-history-player]').forEach(btn => {
    btn.addEventListener('click', () => {
      state.historyPlayerId = btn.dataset.historyPlayer;
      renderApp();
    });
  });

  // Toggle game detail
  document.querySelectorAll('[data-toggle-game]').forEach(row => {
    row.addEventListener('click', () => {
      const gid = row.dataset.toggleGame;
      state.historyOpenId = state.historyOpenId === gid ? null : gid;
      renderApp();
    });
  });

  // Delete game
  document.querySelectorAll('[data-delete-game]').forEach(btn => {
    btn.addEventListener('click', e => {
      e.stopPropagation();
      if (!confirm('Delete this game?')) return;
      deleteGame(btn.dataset.deleteGame);
      state.historyOpenId = null;
      renderApp();
    });
  });

  // STATS events — player pill
  document.querySelectorAll('[data-stats-player]').forEach(btn => {
    btn.addEventListener('click', () => {
      state.currentPlayerId = btn.dataset.statsPlayer;
      renderApp();
    });
  });

  // LEADERBOARD sort
  document.querySelectorAll('[data-lb-sort]').forEach(btn => {
    btn.addEventListener('click', () => {
      state.leaderboardSort = btn.dataset.lbSort;
      renderApp();
    });
  });
}

// =====================================================================
// SECTION 10: UTILITIES
// =====================================================================
function escHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// =====================================================================
// SECTION 11: INIT
// =====================================================================
document.addEventListener('DOMContentLoaded', () => {
  // Auto-select first player if available
  const players = loadPlayers();
  if (players.length > 0 && !state.currentPlayerId) {
    state.currentPlayerId = players[0].id;
  }
  renderApp();
});
