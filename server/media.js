// Keep technical metadata only. Never retain raw streams, paths or transport URLs.
export function language(value) {
  const key = String(value || '')
    .trim()
    .toLowerCase()
    .split(/[-_]/)[0]
  return (
    {
      eng: 'en',
      english: 'en',
      fra: 'fr',
      fre: 'fr',
      spa: 'es',
      ger: 'de',
      deu: 'de',
      ita: 'it',
      jpn: 'ja',
      kor: 'ko',
      por: 'pt',
      zho: 'zh',
      chi: 'zh',
      nld: 'nl',
      dut: 'nl',
      rus: 'ru',
    }[key] || (/^[a-z]{2,3}$/.test(key) ? key : 'und')
  )
}
const yes = (v) => v === true || v === 1 || v === '1'
function track(stream) {
  return {
    language: language(stream.Language || stream.languageTag || stream.languageCode || stream.language),
    default: yes(stream.IsDefault ?? stream.default),
    forced: yes(stream.IsForced ?? stream.forced),
    hearingImpaired: yes(stream.IsHearingImpaired ?? stream.hearingImpaired),
    external: yes(stream.IsExternal) || !!stream.key,
  }
}
export function versions(item, plex = false) {
  const variants = plex ? item.Media || [] : item.MediaSources?.length ? item.MediaSources : [item]
  return variants.flatMap((v) =>
    (plex ? v.Part || [] : [v]).map((part) => {
      const streams = plex ? part.Stream : part.MediaStreams
      const video = streams?.find((x) => x.Type === 'Video' || x.streamType === 1)
      const height = Number(v.height || video?.Height || video?.height) || null
      const width = Number(v.width || video?.Width || video?.width) || null
      const quality = v.videoResolution || (height ? height + 'p' : null)
      const uhd = /^(4k|2160p?)$/i.test(quality) || height >= 2000 || width >= 3800
      const edition = uhd ? '4k' : quality || width ? 'standard' : 'unknown'
      const audio = streams?.filter((x) => x.Type === 'Audio' || x.streamType === 2).map(track) || []
      const subtitles = streams?.filter((x) => x.Type === 'Subtitle' || x.streamType === 3).map(track) || []
      return { quality, edition, scanned: !!streams?.length, audio, subtitles }
    }),
  )
}
export function playbackMode(value) {
  const key = String(value || '')
    .toLowerCase()
    .replace(/[ _-]/g, '')
  return (
    {
      directplay: 'direct_play',
      directstream: 'direct_stream',
      copy: 'direct_stream',
      remux: 'direct_stream',
      transcode: 'transcode',
      transcoding: 'transcode',
    }[key] || 'unknown'
  )
}
export function livePlayback(entry, plex) {
  if (!plex) {
    const mode = playbackMode(entry.PlayState?.PlayMethod)
    if (
      mode === 'transcode' &&
      entry.TranscodingInfo?.IsVideoDirect === true &&
      entry.TranscodingInfo?.IsAudioDirect === true
    )
      return 'direct_stream'
    return mode
  }
  const t = entry.TranscodeSession
  if (!t) return 'direct_play'
  const modes = [t.videoDecision, t.audioDecision, t.decision].map(playbackMode)
  return ['transcode', 'direct_stream', 'direct_play'].find((k) => modes.includes(k)) || 'unknown'
}
export function selectedTracks(entry, plex) {
  const media = entry.Media?.find((x) => yes(x.selected)) || entry.Media?.[0]
  const part = media?.Part?.find((x) => yes(x.selected)) || media?.Part?.[0]
  const streams = plex ? part?.Stream : entry.NowPlayingItem?.MediaStreams
  const result = {}
  for (const [key, type, index] of [
    ['audio', 2, entry.PlayState?.AudioStreamIndex],
    ['subtitle', 3, entry.PlayState?.SubtitleStreamIndex],
  ]) {
    const selected = streams?.find((x) =>
      plex
        ? x.streamType === type && yes(x.selected)
        : x.Type?.toLowerCase() === key && x.Index === index && index != null,
    )
    if (selected) result[key] = track(selected).language
    else if (!plex && key === 'subtitle' && index === -1) result[key] = 'off'
  }
  if (Object.keys(result).length) return result
}
