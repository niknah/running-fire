'use strict';

/* ============================================================
   RUNNING FIRE — input & bootstrap
   ?mp=1  → authoritative multiplayer client
   else   → single-player game
   ============================================================ */

class Input {
  constructor(game) {
    this.game = game;
    this.keys = Object.create(null);
    this.pressed = new Set();
    this.mouse = { x: window.innerWidth / 2, y: window.innerHeight / 2, down: false };
    this.bind();
  }

  bind() {
    const g = this.game;

    window.addEventListener('keydown', (e) => {
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'Tab'].includes(e.code)) e.preventDefault();
      if (!e.repeat) this.pressed.add(e.code);
      this.keys[e.code] = true;

      if (e.code === 'Escape' && !e.repeat) {
        if (g.state === 'playing') g.pause();
        else if (g.state === 'paused') g.resume();
      }
      if (e.code === 'KeyM' && !e.repeat) {
        g.audio.init();
        const muted = g.audio.toggleMute();
        g.ui.showMute(muted);
        if (!muted) g.audio.uiClick();
      }
    });

    window.addEventListener('keyup', (e) => { this.keys[e.code] = false; });
    window.addEventListener('blur', () => {
      this.keys = Object.create(null);
      this.mouse.down = false;
      this.pressed.clear();
    });

    window.addEventListener('mousemove', (e) => {
      this.mouse.x = e.clientX;
      this.mouse.y = e.clientY;
    });

    window.addEventListener('mousedown', (e) => {
      if (e.button === 0) {
        this.mouse.down = true;
        g.audio.init();
        if (g.state === 'playing') { this.mouse.x = e.clientX; this.mouse.y = e.clientY; }
      }
    });
    window.addEventListener('mouseup', (e) => {
      if (e.button === 0) this.mouse.down = false;
    });
    window.addEventListener('contextmenu', (e) => e.preventDefault());

    window.addEventListener('wheel', (e) => {
      if (g.state !== 'playing') return;
      e.preventDefault();
      const dir = Math.sign(e.deltaY);
      g.camera.userZoom = clamp(g.camera.userZoom * (1 - dir * 0.08), 0.68, 1.38);
    }, { passive: false });
  }

  down(code) { return !!this.keys[code]; }

  consume(code) {
    if (this.pressed.has(code)) {
      this.pressed.delete(code);
      return true;
    }
    return false;
  }

  clearPressed() { this.pressed.clear(); }
}

window.addEventListener('load', () => {
  const canvas = document.getElementById('game');
  const params = new URLSearchParams(location.search);
  const netMode = params.has('mp') ? true : params.has('solo') ? false : location.port === '8787';

  if (netMode) {
    document.body.classList.add('net');
    const game = new NetGame(canvas);
    window.game = game;
    window.netGame = game;
    game.start();
  } else {
    document.body.classList.add('solo');
    const game = new Game(canvas);
    window.game = game;
    game.start();

    const origUpdate = game.update.bind(game);
    game.update = (dt) => {
      origUpdate(dt);
      game.input.clearPressed();
    };
  }
});
