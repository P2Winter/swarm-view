# Swarm View

Watch your Codex and Claude Code sessions move in real time. Each project gets a color. Large lights represent sessions, and smaller lights orbit the sessions that launched them. Select a cluster to see who's working, or open **Activity** to catch up on recent events.

[Try the browser demo](https://p2winter.github.io/swarm-view/)  ·  [Download the ZIP](https://github.com/P2Winter/swarm-view/archive/refs/heads/main.zip)

[![Swarm View showing four fictional projects and an accessibility check finishing](docs/preview.jpg)](https://p2winter.github.io/swarm-view/)

## Try it

The demo runs in a browser with fictional projects. You can also extract the ZIP and open `docs/index.html` offline. The demo doesn't connect to a live feed.

## Watch your sessions

1. Install [Python 3.10 or newer](https://www.python.org/downloads/) if needed. The app uses the Python standard library.
2. Download and extract the ZIP.
3. **Windows** users can double-click `Watch Live.cmd`. On **macOS or Linux**, open a terminal in the extracted folder and run `python3 swarm.py`.
4. Start a task in a supported local client. The dashboard opens in your browser and checks for activity every four seconds.

To share your screen with project and agent names hidden, run `python3 swarm.py --private` or `py -3 swarm.py --private` on Windows. You can combine this with `--no-browser` to print the local address, or `--port 8123` to choose a fixed port.

Press **Ctrl+C** in the terminal to stop the app. Otherwise the local server stops after ten minutes without a connected view.

## Controls

| Action | Control |
| --- | --- |
| Follow a project | Click its name or cluster |
| Browse sessions and agents | Click the counts in the dock |
| See recent work | Open **Activity** |
| Replay samples collected in this tab | Select **Replay** after two live samples |
| Pause or resume motion | Space |
| Toggle full screen | F |
| Hide or restore controls | H |
| Close a panel or leave a project | Esc |

Use **Display settings** to adjust particle density and trails, turn off pop-ups or enable the 15 fps power saver. Animation pauses in a hidden tab. The movement illustrates activity and doesn't measure tokens or spending.

## Local data and compatibility

Live mode binds to `127.0.0.1`. It makes no AI requests and sends no session data to GitHub. The visible names, approximate activity times and event categories stay on your computer. Your browser keeps up to 450 snapshots in tab memory and stores display preferences locally. Closing the tab clears its replay. Treat the live page like your development environment. Don't expose it through a public tunnel.

- **Codex** uses read-only queries against compatible `state_*.sqlite` and `thread_history_*.sqlite` databases under `CODEX_HOME` or `~/.codex`. It looks up thread relationships, recent turns and event types.
- **Claude Code** uses active process registrations in `CLAUDE_CONFIG_DIR` or `~/.claude/sessions` and project file timestamps. It reads session and agent metadata, leaving chat logs unopened. Subagent activity is estimated from file updates.
- **Coverage** depends on local client versions. Missing or changed metadata can leave a session off the map. Sessions quiet for 15 minutes move to **Recent**. A long-running task may still be working. For a blank map, check that the client is running on this machine, its data directory is accessible, and a task is active.

## Development

The browser files live in `docs/`. The local server in `swarm.py` serves those same files and enables the live adapter in `activity.py`. Run `python -B -m unittest -v` from the project root to test with synthetic data. No build or package install is required.
