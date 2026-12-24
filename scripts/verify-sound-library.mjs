import fs from "node:fs/promises";
import { chromium } from "playwright";

const ROOT = "public/sound-libraries";
const TZKT = "https://api.tzkt.io/v1";
const MAX_TRACKS = 90;
const MAX_TESTS = 300;
const TIMEOUT_MS = 8000;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function fetchMainnetToken(track) {
  const params = new URLSearchParams({ contract: track.contract, tokenId: String(track.tokenId), limit: "1" });
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const response = await fetch(TZKT + "/tokens?" + params, { signal: AbortSignal.timeout(12000) });
      if (response.status === 429 || response.status >= 500) {
        await sleep(1200 * (attempt + 1));
        continue;
      }
      if (!response.ok) return null;
      const rows = await response.json();
      const token = rows[0];
      if (!token) return null;
      if (String(token.contract?.address || "").toLowerCase() !== String(track.contract).toLowerCase()) return null;
      if (String(token.tokenId) !== String(track.tokenId)) return null;
      if (token.standard && token.standard.toLowerCase() !== "fa2") return null;
      return token;
    } catch {
      await sleep(1000 * (attempt + 1));
    }
  }
  return null;
}

async function browserMediaTest(page, audioSources, coverSources) {
  return page.evaluate(async ({ audioSources, coverSources, timeoutMs }) => {
    const loadImage = async urls => {
      if (!urls.length) return null;
      return new Promise(resolve => {
        let remaining = urls.length;
        let settled = false;
        const finish = value => {
          if (settled) return;
          settled = true;
          resolve(value);
        };
        for (const url of urls) {
          const image = new Image();
          const timer = setTimeout(() => {
            remaining--;
            if (remaining === 0) finish(null);
          }, timeoutMs);
          image.onload = () => {
            clearTimeout(timer);
            if (image.naturalWidth > 0 && image.naturalHeight > 0) finish(url);
            else {
              remaining--;
              if (remaining === 0) finish(null);
            }
          };
          image.onerror = () => {
            clearTimeout(timer);
            remaining--;
            if (remaining === 0) finish(null);
          };
          image.src = url;
        }
      });
    };

    const playAudio = async urls => {
      for (const url of urls) {
        const result = await new Promise(resolve => {
          const audio = new Audio();
          let settled = false;
          const finish = value => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            audio.pause();
            audio.removeAttribute("src");
            audio.load();
            resolve(value);
          };
          const timer = setTimeout(() => finish(null), timeoutMs);
          audio.preload = "auto";
          audio.addEventListener("playing", () => {
            setTimeout(() => finish(audio.currentTime > 0.05 && audio.readyState >= 2 ? url : null), 450);
          }, { once: true });
          audio.addEventListener("error", () => finish(null), { once: true });
          audio.src = url;
          audio.load();
          audio.play().catch(() => finish(null));
        });
        if (result) return result;
      }
      return null;
    };

    const coverUrl = await loadImage(coverSources);
    if (!coverUrl) return { ok: false, reason: "cover_not_loaded" };
    const audioUrl = await playAudio(audioSources);
    if (!audioUrl) return { ok: false, reason: "audio_playback_not_confirmed", coverUrl };
    return { ok: true, coverUrl, audioUrl };
  }, { audioSources, coverSources, timeoutMs: TIMEOUT_MS });
}

async function main() {
  const candidatePath = ROOT + "/candidate-tracks.json";
  const libraryPath = ROOT + "/sound_lib_001.json";
  const indexPath = ROOT + "/index.json";
  const candidates = JSON.parse(await fs.readFile(candidatePath, "utf8"));
  const tracks = Array.isArray(candidates.tracks) ? candidates.tracks : [];
  const browser = await chromium.launch({ headless: true, args: ["--autoplay-policy=no-user-gesture-required", "--no-sandbox"] });
  const page = await browser.newPage();
  await page.goto("https://yagyuranzou.github.io/RAW-Wallet/", { waitUntil: "domcontentloaded", timeout: 30000 });
  const verified = [];
  let rejected = 0;

  try {
    for (const track of tracks.slice(0, MAX_TESTS)) {
      if (verified.length >= MAX_TRACKS) break;
      const artist = String(track.artist || "").trim();
      const hasMetadata = Boolean(
        track.title && track.title !== "Untitled" &&
        artist && artist !== "Unknown creator" &&
        track.audioUri &&
        (track.coverUri || track.uploaderAvatarUri)
      );
      if (!hasMetadata) {
        track.verification = { ...track.verification, status: "rejected", playbackConfirmed: false, note: "Required title, artist, audio URI, or cover/avatar metadata is missing." };
        rejected++;
        continue;
      }

      const mainnetToken = await fetchMainnetToken(track);
      if (!mainnetToken) {
        track.verification = { ...track.verification, status: "rejected", playbackConfirmed: false, note: "Tezos mainnet FA2 token provenance could not be confirmed by TzKT." };
        rejected++;
        continue;
      }

      const audioSources = track.audioSources?.length ? track.audioSources.slice(0, 4) : [track.audioUri];
      const coverSources = track.coverSources?.length ? track.coverSources.slice(0, 4) : [track.coverUri || track.uploaderAvatarUri];
      const media = await browserMediaTest(page, audioSources, coverSources);
      if (!media.ok) {
        track.verification = {
          ...track.verification, status: "candidate", playbackConfirmed: false,
          mainnetConfirmed: true, browserTest: media.reason,
          note: "Mainnet token found, but browser image/audio playback test did not pass."
        };
        continue;
      }

      track.verification = {
        status: "playable",
        playbackConfirmed: true,
        mainnetConfirmed: true,
        metadataConfirmed: true,
        coverLoaded: true,
        audioLoaded: true,
        browser: "Chromium HTMLMediaElement",
        verifiedAt: new Date().toISOString(),
        verifiedAudioSource: media.audioUrl,
        verifiedCoverSource: media.coverUrl,
        note: "Tezos mainnet FA2 provenance confirmed; cover loaded; browser audio entered playing state and playback time advanced."
      };
      verified.push(track);
      console.log("PLAYABLE " + track.contract + ":" + track.tokenId + " · " + track.title + " · " + artist);
    }
  } finally {
    await page.close();
    await browser.close();
  }

  const finalTracks = verified.slice(0, MAX_TRACKS);
  const verifiedAt = new Date().toISOString();
  candidates.generatedAt = verifiedAt;
  candidates.verificationRun = {
    verifiedAt,
    method: "TzKT mainnet FA2 provenance + Chromium image load + HTMLMediaElement playing event and advancing currentTime",
    testedCount: Math.min(tracks.length, MAX_TESTS),
    playableCount: finalTracks.length,
    rejectedCount: rejected,
    maxTracks: MAX_TRACKS,
    maxTests: MAX_TESTS
  };
  await fs.writeFile(candidatePath, JSON.stringify(candidates, null, 2) + "\n");

  const library = JSON.parse(await fs.readFile(libraryPath, "utf8"));
  library.status = finalTracks.length >= 40 ? "ready" : "collecting";
  library.verifiedAt = verifiedAt;
  library.trackCount = finalTracks.length;
  library.target = { minimum: 40, maximum: 90 };
  library.verificationMethod = candidates.verificationRun.method;
  library.tracks = finalTracks;
  await fs.writeFile(libraryPath, JSON.stringify(library, null, 2) + "\n");

  const index = JSON.parse(await fs.readFile(indexPath, "utf8"));
  const entry = (index.libraries || []).find(item => item.id === "sound_lib_001");
  if (entry) {
    entry.status = library.status;
    entry.trackCount = finalTracks.length;
    entry.lastVerifiedAt = verifiedAt;
  }
  await fs.writeFile(indexPath, JSON.stringify(index, null, 2) + "\n");

  const columns = [
    ["track_title", t => t.title], ["artist", t => t.artist], ["platform", t => t.platform],
    ["collection", t => t.collection], ["collection_creator", t => t.artist], ["license", t => ""],
    ["token_id", t => t.tokenId], ["contract", t => t.contract], ["token_url", t => t.tokenUrl],
    ["audio_uri", t => t.audioUri], ["cover_uri", t => t.coverUri], ["creator_avatar_uri", t => t.uploaderAvatarUri],
    ["source_pool_id", t => t.sourcePoolId], ["discovery_status", t => t.verification?.status],
    ["audio_gateway_http_status", t => t.discovery?.audioGatewayProbe?.status ?? ""],
    ["cover_gateway_http_status", t => t.discovery?.coverGatewayProbe?.status ?? ""],
    ["playback_status", t => t.verification?.status],
    ["playback_confirmed", t => t.verification?.playbackConfirmed],
    ["scanned_at", t => t.discovery?.scannedAt]
  ];
  const cell = value => '"' + String(value ?? "").replace(/"/g, '""') + '"';
  const csv = [columns.map(([name]) => name).join(","), ...tracks.map(t => columns.map(([, get]) => cell(get(t))).join(","))].join("\n") + "\n";
  await fs.writeFile(ROOT + "/phantom-array-candidate-index.csv", csv);

  console.log(JSON.stringify({
    testedCount: candidates.verificationRun.testedCount,
    playableCount: finalTracks.length,
    rejectedCount: rejected,
    libraryStatus: library.status,
    libraryTrackCount: library.trackCount
  }, null, 2));
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
