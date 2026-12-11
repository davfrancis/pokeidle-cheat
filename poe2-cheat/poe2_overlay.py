"""poe2-overlay — auto-flask + HUD de zona para Path of Exile 2 (Windows).

Le por fora: nao le memoria, nao injeta nada, funciona com o jogo original.
  * Auto-flask de vida e mana lendo a cor dos globos por captura de tela.
  * HUD de zona/tempo/mortes lendo o Client.txt do jogo.
  * Atalho de price-check que copia o item e abre o trade oficial.

Atalhos globais:
  F7        calibra o globo de VIDA (mouse sobre o centro do globo)
  Shift+F7  calibra o globo de MANA
  F8        liga/desliga o auto-flask
  F9        fecha tudo (panic)
  F10       price-check do item sob o mouse

Uso:
  python poe2_overlay.py                    # usa poe2_config.json
  python poe2_overlay.py --hp 45 --mana 20  # ajusta limiares na hora
  python poe2_overlay.py --sem-mana --sem-overlay
"""

from __future__ import annotations

import argparse
import ctypes
from ctypes import wintypes
import json
import os
import re
import sys
import threading
import time
import urllib.parse
import webbrowser
from pathlib import Path

DIR = Path(__file__).resolve().parent
CFG_PATH = DIR / "poe2_config.json"

PADRAO = {
    "hp_ponto": None,
    "hp_raio": 42,
    "hp_limiar": 55,
    "mana_ponto": None,
    "mana_raio": 30,
    "mana_limiar": 25,
    "tecla_hp": "1",
    "tecla_mana": "2",
    "cooldown": 1.0,
    "overlay": True,
    "log": None,
    "sem_mana": False,
}

TITULO_JOGO = "path of exile"
REG_ZONA = re.compile(r"You have entered (.+?)[.]?\s*$", re.IGNORECASE)
REG_MORTE = re.compile(r"(You have been slain|You have died)", re.IGNORECASE)

user32 = ctypes.windll.user32


# ---------------------------------------------------------------- utilidades

def dpi_aware() -> None:
    """Coordenadas do mouse e do mss precisam bater com o pixel fisico."""
    for chamada in (
        lambda: ctypes.windll.shcore.SetProcessDpiAwareness(2),
        lambda: user32.SetProcessDPIAware(),
    ):
        try:
            chamada()
            return
        except Exception:
            continue


def hwnd_ativo() -> int:
    return user32.GetForegroundWindow()


def titulo_ativo() -> str:
    buf = ctypes.create_unicode_buffer(512)
    user32.GetWindowTextW(hwnd_ativo(), buf, 512)
    return buf.value


def jogo_em_foco() -> bool:
    return TITULO_JOGO in titulo_ativo().lower()


def pos_mouse() -> tuple[int, int]:
    pt = wintypes.POINT()
    user32.GetCursorPos(ctypes.byref(pt))
    return pt.x, pt.y


def carregar_cfg() -> dict:
    cfg = dict(PADRAO)
    if CFG_PATH.exists():
        try:
            dados = json.loads(CFG_PATH.read_text(encoding="utf-8"))
            if isinstance(dados, dict):
                cfg.update({k: v for k, v in dados.items() if k in PADRAO})
        except Exception as exc:
            print(f"[cfg] ignorando {CFG_PATH.name}: {exc}")
    return cfg


def salvar_cfg(cfg: dict) -> None:
    try:
        CFG_PATH.write_text(json.dumps(cfg, indent=2), encoding="utf-8")
    except Exception as exc:
        print(f"[cfg] falha ao salvar: {exc}")


def achar_log() -> Path | None:
    docs = Path(os.environ.get("USERPROFILE", "")) / "Documents"
    candidatos = [
        docs / "My Games" / "Path of Exile 2" / "logs" / "Client.txt",
        docs / "My Games" / "Path of Exile 2" / "logs" / "client.txt",
        Path(os.environ.get("USERPROFILE", "")) / "OneDrive" / "Documents"
        / "My Games" / "Path of Exile 2" / "logs" / "Client.txt",
    ]
    for c in candidatos:
        if c.exists():
            return c
    try:
        for c in docs.glob("**/Path of Exile 2/logs/[Cc]lient.txt"):
            return c
    except Exception:
        pass
    return None


def ler_item_clipboard(janela) -> str:
    try:
        return janela.clipboard_get()
    except Exception:
        return ""


def nome_do_item(texto: str) -> str | None:
    linhas = [l.strip() for l in texto.splitlines()]
    if not any(l.lower().startswith("rarity:") for l in linhas):
        return None
    for i, linha in enumerate(linhas):
        if linha.lower().startswith("rarity:"):
            raridade = linha.split(":", 1)[1].strip().lower()
            depois = [l for l in linhas[i + 1:] if l and l != "--------"]
            if not depois:
                return None
            if raridade in ("normal", "magic"):
                return " ".join(depois[:2])
            return depois[0]
    return None


def abrir_trade(nome: str) -> None:
    consulta = urllib.parse.quote(json.dumps(
        {"query": {"status": {"option": "online"}, "type": nome}, "sort": {"price": "asc"}}
    ))
    webbrowser.open(
        "https://www.pathofexile.com/trade2/search/poe2/Standard?q=" + consulta
    )


# ------------------------------------------------------------------ leitura

class Globos:
    """Estima a fracao preenchida de um globo pela cor dos pixels."""

    def __init__(self) -> None:
        import mss

        self.sct = (getattr(mss, "MSS", None) or mss.mss)()

    def _fracao(self, ponto, raio: float, cor: str) -> float:
        x, y = ponto
        r = max(6.0, float(raio))
        hw, hh = int(r * 0.80), int(r * 0.92)
        caixa = {"left": x - hw, "top": y - hh, "width": hw * 2, "height": hh * 2}
        if caixa["width"] < 2 or caixa["height"] < 2:
            return 0.0
        bruto = self.sct.grab(caixa).bgra  # B,G,R,A
        total = acertos = 0
        for i in range(0, len(bruto) - 4, 16):
            b, g, rr = bruto[i], bruto[i + 1], bruto[i + 2]
            total += 1
            if cor == "red":
                if rr > 70 and rr > g * 1.55 and rr > b * 1.55:
                    acertos += 1
            else:
                if b > 70 and b > rr * 1.25 and b > g * 1.15:
                    acertos += 1
        return acertos / total if total else 0.0

    def vida(self, ponto, raio) -> float:
        return self._fracao(ponto, raio, "red")

    def mana(self, ponto, raio) -> float:
        return self._fracao(ponto, raio, "blue")


# ------------------------------------------------------------------- estado

class Estado:
    def __init__(self) -> None:
        self.trava = threading.Lock()
        self.zona = "?"
        self.entrou = time.time()
        self.mortes = 0
        self.vida = 0.0
        self.mana = 0.0
        self.auto = True
        self.hp_min = 100.0
        self.zona_hist: list[str] = []
        self.aviso = ""

    def set(self, **kw) -> None:
        with self.trava:
            for k, v in kw.items():
                setattr(self, k, v)

    def snap(self) -> dict:
        with self.trava:
            return {
                "zona": self.zona,
                "entrou": self.entrou,
                "mortes": self.mortes,
                "vida": self.vida,
                "mana": self.mana,
                "auto": self.auto,
                "hp_min": self.hp_min,
                "historico": list(self.zona_hist[-4:]),
                "aviso": self.aviso,
            }


# -------------------------------------------------------------------- log

def vigiar_log(caminho: Path | None, est: Estado, parar: threading.Event) -> None:
    if caminho is None:
        est.set(aviso="Client.txt nao encontrado")
        return
    pos = 0
    while not parar.is_set():
        try:
            if not caminho.exists():
                time.sleep(2)
                continue
            with caminho.open("r", encoding="utf-8", errors="ignore") as fh:
                if pos == 0:
                    fh.seek(0, os.SEEK_END)
                    pos = fh.tell()
                fh.seek(pos)
                for linha in fh:
                    m = REG_ZONA.search(linha)
                    if m:
                        zona = m.group(1).strip().rstrip(".")
                        snap = est.snap()
                        hist = snap["historico"] + [snap["zona"]]
                        est.set(zona=zona, entrou=time.time(), zona_hist=hist[-8:])
                        continue
                    if REG_MORTE.search(linha):
                        est.set(mortes=est.snap()["mortes"] + 1)
                pos = fh.tell()
        except Exception as exc:
            est.set(aviso=f"log: {exc}")
        parar.wait(0.6)


# ------------------------------------------------------------------ flask

def loop_flask(cfg: dict, est: Estado, parar: threading.Event, teclado) -> None:
    globos = Globos()
    ultimo = {"hp": 0.0, "mana": 0.0}
    while not parar.is_set():
        parar.wait(0.09)
        if parar.is_set():
            break
        ponto_hp = cfg.get("hp_ponto")
        if not ponto_hp:
            continue
        if not est.snap()["auto"]:
            continue
        if not jogo_em_foco():
            continue
        try:
            vida = globos.vida(ponto_hp, cfg["hp_raio"])
            mana = 0.0
            if cfg.get("mana_ponto") and not cfg.get("sem_mana"):
                mana = globos.mana(cfg["mana_ponto"], cfg["mana_raio"])
        except Exception:
            continue
        snap = est.snap()
        est.set(vida=vida, mana=mana, hp_min=min(snap["hp_min"], vida))
        if vida < 0.015:
            continue  # morto
        agora = time.time()
        if vida * 100 <= cfg["hp_limiar"] and agora - ultimo["hp"] >= cfg["cooldown"]:
            teclado.press(cfg["tecla_hp"])
            teclado.release(cfg["tecla_hp"])
            ultimo["hp"] = agora
        if (
            cfg.get("mana_ponto")
            and not cfg.get("sem_mana")
            and 0.015 < mana * 100 <= cfg["mana_limiar"]
            and agora - ultimo["mana"] >= cfg["cooldown"]
        ):
            teclado.press(cfg["tecla_mana"])
            teclado.release(cfg["tecla_mana"])
            ultimo["mana"] = agora


# ---------------------------------------------------------------- overlay

FUNDO = "#0b0d10"
TINTA = "#e8eef6"
VERDE = "#39d353"
AMBAR = "#d9a53b"
VERM = "#e5533d"


def criar_overlay(est: Estado) -> object:
    import tkinter as tk

    janela = tk.Tk()
    janela.title("poe2-overlay")
    janela.overrideredirect(True)
    janela.attributes("-topmost", True)
    janela.attributes("-alpha", 0.86)
    janela.configure(bg=FUNDO)
    janela.geometry("420x132+40+40")

    ctk = ctypes.windll.user32
    hwnd = ctk.GetParent(janela.winfo_id()) or janela.winfo_id()
    estilo = ctk.GetWindowLongW(hwnd, -20)
    ctk.SetWindowLongW(
        hwnd, -20, estilo | 0x80000 | 0x20 | 0x8000000 | 0x80  # layered|transparent|noactivate|toolwindow
    )

    zona = tk.Label(janela, text="zona ?", bg=FUNDO, fg=TINTA,
                    font=("Consolas", 13, "bold"), anchor="w")
    zona.pack(fill="x", padx=10, pady=(8, 0))

    info = tk.Label(janela, text="", bg=FUNDO, fg="#8fa3b8", font=("Consolas", 9), anchor="w")
    info.pack(fill="x", padx=10)

    barra = tk.Canvas(janela, height=12, bg="#1b2129", highlightthickness=0)
    barra.pack(fill="x", padx=10, pady=(6, 0))
    preench = barra.create_rectangle(0, 0, 0, 12, fill=VERM, width=0)

    barra_mana = tk.Canvas(janela, height=6, bg="#1b2129", highlightthickness=0)
    barra_mana.pack(fill="x", padx=10, pady=(3, 0))
    preench_mana = barra_mana.create_rectangle(0, 0, 0, 6, fill="#3d7be5", width=0)

    rodape = tk.Label(janela, text="", bg=FUNDO, fg="#6f8093", font=("Consolas", 8), anchor="w")
    rodape.pack(fill="x", padx=10, pady=(4, 6))

    def pintar() -> None:
        s = est.snap()
        largura = max(barra.winfo_width(), 10)
        barra.coords(preench, 0, 0, largura * min(s["vida"], 1.0), 12)
        barra.itemconfig(preench, fill=VERM if s["vida"] * 100 < 35 else AMBAR if s["vida"] * 100 < 60 else VERDE)
        barra_mana.coords(preench_mana, 0, 0, largura * min(s["mana"], 1.0), 6)
        zona.config(text=f"{s['zona']}")
        minutos = (time.time() - s["entrou"]) / 60
        info.config(text=f"zona ha {minutos:4.1f} min   mortes {s['mortes']}   vida min {s['hp_min']*100:3.0f}%")
        rodape.config(text=(f"AUTO ON  F8 off | F9 sair  {s['aviso']}" if s["auto"] else "AUTO OFF  F8 liga | F9 sair"))
        janela.after(250, pintar)

    pintar()
    return janela


# ------------------------------------------------------------------ main

def main() -> int:
    ap = argparse.ArgumentParser(description="Auto-flask + HUD para Path of Exile 2")
    ap.add_argument("--hp", type=float, default=None, help="limiar de vida em %% (padrao 55)")
    ap.add_argument("--mana", type=float, default=None, help="limiar de mana em %% (padrao 25)")
    ap.add_argument("--log", default=None, help="caminho do Client.txt")
    ap.add_argument("--sem-mana", action="store_true", help="nao usa o globo de mana")
    ap.add_argument("--sem-overlay", action="store_true", help="so auto-flask, sem HUD")
    ap.add_argument("--calibrar", choices=["hp", "mana"], help="grava o ponto sob o mouse e sai")
    ap.add_argument("--teste", action="store_true", help="imprime a leitura do globo por 6s")
    args = ap.parse_args()

    if sys.platform != "win32":
        print("Windows apenas.")
        return 1
    try:
        from pynput import keyboard
    except ImportError:
        print("falta pynput:  pip install mss pynput")
        return 1

    dpi_aware()
    cfg = carregar_cfg()
    if args.hp is not None:
        cfg["hp_limiar"] = max(5.0, min(95.0, args.hp))
    if args.mana is not None:
        cfg["mana_limiar"] = max(5.0, min(95.0, args.mana))
    if args.log:
        cfg["log"] = args.log
    if args.sem_overlay:
        cfg["overlay"] = False
    if args.sem_mana:
        cfg["sem_mana"] = True
    if args.calibrar:
        x, y = pos_mouse()
        cfg[f"{args.calibrar}_ponto"] = [x, y]
        salvar_cfg(cfg)
        print(f"[calibra] {args.calibrar} -> {x},{y}  (raio {cfg[args.calibrar + '_raio']})")
        return 0
    if args.teste:
        globos = Globos()
        x, y = pos_mouse()
        print(f"[teste] lendo {x},{y} por 6s — vida / mana")
        for _ in range(20):
            print(f"  vida {globos.vida((x, y), cfg['hp_raio'])*100:5.1f}%"
                  f"  mana {globos.mana((x, y), cfg['mana_raio'])*100:5.1f}%")
            time.sleep(0.3)
        return 0

    est = Estado()
    parar = threading.Event()
    teclado = keyboard.Controller()

    log_path = Path(cfg["log"]) if cfg.get("log") else achar_log()
    threading.Thread(target=vigiar_log, args=(log_path, est, parar), daemon=True).start()
    threading.Thread(target=loop_flask, args=(cfg, est, parar, teclado), daemon=True).start()
    print(f"[hud] log: {log_path or 'nao encontrado'}")
    print(f"[auto] vida <= {cfg['hp_limiar']:.0f}%  mana <= {cfg['mana_limiar']:.0f}%  teclas {cfg['tecla_hp']}/{cfg['tecla_mana']}")

    janela = criar_overlay(est) if cfg["overlay"] else None

    def calibrar(chave: str, raio: str) -> None:
        x, y = pos_mouse()
        cfg[f"{chave}_ponto"] = [x, y]
        salvar_cfg(cfg)
        est.set(aviso=f"{chave} calibrado em {x},{y} (r={cfg[raio]})")
        print(f"[calibra] {chave} -> {x},{y}")

    def alternar() -> None:
        est.set(auto=not est.snap()["auto"])

    def price_check() -> None:
        with_c = teclado
        with_c.press(keyboard.Key.ctrl)
        with_c.press("c")
        with_c.release("c")
        with_c.release(keyboard.Key.ctrl)
        time.sleep(0.25)
        if janela is None:
            return
        nome = nome_do_item(ler_item_clipboard(janela))
        if nome:
            est.set(aviso=f"trade: {nome}")
            abrir_trade(nome)
        else:
            est.set(aviso="item nao copiado (mouse sobre o item)")

    def sair() -> None:
        parar.set()
        salvar_cfg(cfg)
        if janela is not None:
            janela.after(120, janela.destroy)
        else:
            est.set(aviso="encerrado")

    atalhos = keyboard.GlobalHotKeys({
        "<f7>": lambda: calibrar("hp", "hp_raio"),
        "<shift>+<f7>": lambda: calibrar("mana", "mana_raio"),
        "<f8>": alternar,
        "<f9>": sair,
        "<f10>": price_check,
    })
    atalhos.start()

    if janela is not None:
        janela.protocol("WM_DELETE_WINDOW", sair)
        janela.mainloop()
    else:
        try:
            while not parar.is_set():
                time.sleep(0.3)
        except KeyboardInterrupt:
            sair()
    atalhos.stop()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
