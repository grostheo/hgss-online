// Lecture de la RAM DS de HeartGold/SoulSilver depuis le tas WebAssembly de l'émulateur.
//
// Principe :
//  1. Au démarrage, la DS recopie l'en-tête de la cartouche à RAM + 0x3FFE00.
//     On cherche donc les 16 premiers octets de la ROM (titre + code jeu) dans le tas
//     de l'émulateur : position trouvée - 0x3FFE00 = début de la RAM principale émulée.
//  2. Dans ces 4 Mo, on cherche la structure LocalMapObject du joueur (id 255),
//     décrite par la décompilation pret/pokeheartgold (include/map_object.h).
//     On ne dépend d'aucune adresse fixe : ça marche en FR, EN, etc.
(function (root) {
  'use strict';

  const MAIN_RAM_SIZE = 0x400000;
  const HEADER_OFFSET = 0x3FFE00;
  const OBJ_SIZE = 0x12C;
  const PLAYER_ID = 255;
  const FX_TILE = 0x10000;      // 1 case = 16 unités = 16 * 4096 en fx32
  const FX_HALF = 0x8000;

  // Offsets dans LocalMapObject
  const O = {
    flags: 0x00, id: 0x08, mapId: 0x0C, spriteId: 0x10,
    facing: 0x28, curX: 0x64, curY: 0x68, curZ: 0x6C,
    posX: 0x70, posY: 0x74, posZ: 0x78, manager: 0xB4,
  };
  const FLAG_ACTIVE = 1;

  class HGSSMemory {
    /**
     * @param {() => Uint8Array} getHeap  renvoie le tas actuel (il peut être réalloué)
     * @param {Uint8Array} romHeader      au moins les 16 premiers octets du fichier .nds
     */
    constructor(getHeap, romHeader) {
      this.getHeap = getHeap;
      this.signature = romHeader.slice(0, 16);
      this.ramBase = -1;     // index dans le tas de l'adresse DS 0x02000000
      this.playerOff = -1;   // index dans le tas de la structure du joueur
      this._buf = null;
      this._dv = null;
      this.lastScan = -Infinity;
    }

    _view() {
      const heap = this.getHeap();
      if (!heap) return null;
      if (heap.buffer !== this._buf) {
        this._buf = heap.buffer;
        this._dv = new DataView(heap.buffer, heap.byteOffset, heap.byteLength);
        this._heap = heap;
      }
      return this._dv;
    }

    /** Cherche la RAM principale. Renvoie true si trouvée. */
    findRamBase() {
      const dv = this._view();
      if (!dv) return false;
      const heap = this._heap, sig = this.signature, first = sig[0];
      const candidates = [];
      let i = heap.indexOf(first, HEADER_OFFSET);
      while (i !== -1) {
        let ok = true;
        for (let k = 1; k < sig.length; k++) if (heap[i + k] !== sig[k]) { ok = false; break; }
        if (ok) {
          const base = i - HEADER_OFFSET;
          if (base >= 0 && base + MAIN_RAM_SIZE <= heap.length) candidates.push(base);
        }
        i = heap.indexOf(first, i + 1);
      }
      // Plusieurs copies de l'en-tête peuvent exister (la ROM elle-même est en mémoire).
      // La bonne est celle qui contient le joueur ; sinon on garde la première.
      this.candidates = candidates;
      for (const base of candidates) {
        const p = this._scanPlayer(base);
        if (p !== -1) { this.ramBase = base; this.playerOff = p; return true; }
      }
      if (candidates.length && this.ramBase === -1) this.ramBase = candidates[0];
      return this.ramBase !== -1;
    }

    _headerAt(base) {
      const heap = this._heap, sig = this.signature, at = base + HEADER_OFFSET;
      if (!heap || at + sig.length > heap.length) return false;
      for (let k = 0; k < sig.length; k++) if (heap[at + k] !== sig[k]) return false;
      return true;
    }

    _isPlayer(off, base) {
      const dv = this._dv;
      if (off < 0 || off + OBJ_SIZE > dv.byteLength) return false;
      if (dv.getUint32(off + O.id, true) !== PLAYER_ID) return false;
      const flags = dv.getUint32(off + O.flags, true);
      if (!(flags & FLAG_ACTIVE)) return false;
      const x = dv.getUint32(off + O.curX, true), z = dv.getUint32(off + O.curZ, true);
      if (x > 4096 || z > 4096) return false;
      const px = dv.getInt32(off + O.posX, true), pz = dv.getInt32(off + O.posZ, true);
      if (Math.abs(px - (x * FX_TILE + FX_HALF)) > FX_TILE) return false;
      if (Math.abs(pz - (z * FX_TILE + FX_HALF)) > FX_TILE) return false;
      const facing = dv.getUint32(off + O.facing, true);
      if (facing > 3) return false;
      const mgr = dv.getUint32(off + O.manager, true);
      if (mgr < 0x02000000 || mgr >= 0x02400000) return false;
      if (base !== undefined && (off < base || off >= base + MAIN_RAM_SIZE)) return false;
      return true;
    }

    _scanPlayer(base) {
      const dv = this._view();
      if (!dv) return -1;
      const end = Math.min(base + MAIN_RAM_SIZE - OBJ_SIZE, dv.byteLength - OBJ_SIZE);
      // On parcourt les mots à la recherche de l'id 255 (structure alignée sur 4 octets).
      for (let off = base + O.id; off < end; off += 4) {
        if (dv.getUint32(off, true) !== PLAYER_ID) continue;
        const start = off - O.id;
        if (this._isPlayer(start, base)) return start;
      }
      return -1;
    }

    /**
     * Lit l'état du joueur. Renvoie null si le joueur n'est pas sur la carte
     * (combat, menu plein écran, écran titre…).
     */
    read(now = Date.now()) {
      const dv = this._view();
      if (!dv) return null;
      if (this.playerOff === -1 || !this._isPlayer(this.playerOff, this.ramBase)) {
        this.playerOff = -1;
        if (now - this.lastScan < 400) return null; // on ne rescanne pas à chaque image
        this.lastScan = now;
        if (this.ramBase === -1 || !this._headerAt(this.ramBase)) {
          // RAM pas encore trouvée, ou elle a bougé (cœur rechargé) : recherche complète
          this.ramBase = -1;
          this.findRamBase();
        } else {
          // on teste la RAM retenue puis les autres copies de l'en-tête
          for (const base of [this.ramBase, ...(this.candidates || [])]) {
            if (!this._headerAt(base)) continue;
            const p = this._scanPlayer(base);
            if (p !== -1) { this.ramBase = base; this.playerOff = p; break; }
          }
        }
        if (this.playerOff === -1) return null;
      }
      const o = this.playerOff;
      return {
        mapId: dv.getUint32(o + O.mapId, true),
        x: dv.getUint32(o + O.curX, true),
        y: dv.getInt32(o + O.curY, true),
        z: dv.getUint32(o + O.curZ, true),
        px: dv.getInt32(o + O.posX, true),
        py: dv.getInt32(o + O.posY, true),
        pz: dv.getInt32(o + O.posZ, true),
        facing: dv.getUint32(o + O.facing, true),
        sprite: dv.getUint32(o + O.spriteId, true),
      };
    }

    /** Adresse DS (0x02xxxxxx) de la structure du joueur, pour le débogage. */
    playerAddress() {
      return this.playerOff === -1 ? null : 0x02000000 + (this.playerOff - this.ramBase);
    }
  }

  HGSSMemory.constants = { MAIN_RAM_SIZE, HEADER_OFFSET, OBJ_SIZE, PLAYER_ID, FX_TILE, FX_HALF, O };
  if (typeof module !== 'undefined' && module.exports) module.exports = HGSSMemory;
  else root.HGSSMemory = HGSSMemory;
})(typeof window !== 'undefined' ? window : globalThis);
