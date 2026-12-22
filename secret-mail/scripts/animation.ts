import sharp from 'sharp'

// Цикл в 3 секунды. Все траектории возвращаются в начальное положение.
const width = 720,
  height = 440,
  count = 54
const bg = await sharp('assets/winter.webp')
  .resize(width, height)
  .png()
  .toBuffer()
const logo = await sharp('assets/rameev.png').resize(136).png().toBuffer()
const frames: Buffer[] = []
const tau = Math.PI * 2
const snow = Array.from({ length: 110 }, (_, i) => ({
  x: (i * 199.61) % width,
  y: (i * 71.37) % height,
  r: 0.6 + (i % 6) * 0.28,
}))
const frost = Array.from(
  { length: 6 },
  (_, i) =>
    '<path d="M0 0V-14 M-5 -10L0 -6L5 -10" transform="rotate(' +
    60 * i +
    ')"/>',
).join('')
for (let f = 0; f < count; f++) {
  const t = (tau * f) / count
  const wave = Math.sin(t)
  const open = Math.min(1, Math.max(0, 0.65 - 1.6 * Math.cos(t)))
  const lift = Math.max(0, -Math.cos(t)) * 45
  const flap = Math.cos(Math.PI * open)
  const lid = `<g transform="translate(0,-49) scale(1,${flap})"><path d="M-94 0H94L7 66Q0 71 -7 66Z" fill="url(#fold)" stroke="#ab7c53" stroke-width="1.5"/><path d="M-88 1L0 63L88 1" stroke="#d8ae68" fill="none" stroke-width="2"/></g>`
  const flakes = snow
    .map(
      ({ x, y, r }, i) =>
        `<circle cx="${x + 12 * Math.sin(t + i)}" cy="${((y + (f / count) * (height + 8) * ((i % 3) + 1)) % (height + 8)) - 4}" r="${r}" fill="white" opacity="${0.6 + 0.3 * Math.cos(t + i)}"/>`,
    )
    .join('')
  const stars = [
    [-135, -48],
    [133, -3],
    [107, -87],
    [-109, 29],
    [-228, -146],
    [224, -150],
  ]
    .map(
      ([x, y], i) =>
        `<path fill="#ffe1a0" transform="translate(${x},${y}) scale(${1 + 0.38 * Math.cos(2 * t + i)})" d="M0 -12Q1 -1 8 0Q1 1 0 12Q-1 1 -8 0Q-1 -1 0 -12"/>`,
    )
    .join('')
  const art =
    Buffer.from(`<svg width="720" height="440" xmlns="http://www.w3.org/2000/svg">
 <defs>
 <linearGradient id="fold" x2="0" y2="1"><stop stop-color="#fffdf0"/><stop offset="1" stop-color="#e2bb8a"/></linearGradient>
 <linearGradient id="paper" x2="0.4" y2="1"><stop stop-color="#fff6da"/><stop offset="1" stop-color="#ffebce"/></linearGradient>
 <radialGradient id="seal" cx=".35" cy=".2" r=".8"><stop stop-color="#f26253"/><stop offset=".6" stop-color="#b72131"/><stop offset="1" stop-color="#730e25"/></radialGradient>
 <radialGradient id="night"><stop stop-color="#032131" stop-opacity=".85"/><stop offset="1" stop-color="#123544" stop-opacity="0"/></radialGradient>
 </defs>
 <ellipse cx="360" cy="85" rx="340" ry="110" fill="url(#night)"/>
 <text x="360" y="91" text-anchor="middle" fill="#fff3d4" font-family="Georgia, serif" font-weight="bold" font-size="46">Секретная почта</text>
 <ellipse cx="360" cy="346" rx="${87 - 6 * wave}" ry="11" fill="url(#night)" opacity=".55"/>
 <g transform="translate(360,${237 + 6 * wave})">${stars}
 <g transform="rotate(${-5 + 4 * wave}) scale(${0.98 + 0.03 * Math.cos(t)},1)">
 <rect x="-94" y="-49" width="188" height="112" rx="5" fill="#a96c49"/>
 ${flap < 0 ? lid : ''}
 <g transform="translate(0,${-lift})">
 <rect x="-80" y="-45" width="160" height="94" rx="4" fill="#156273" stroke="#f8d194" stroke-width="4"/>
 <g transform="translate(0,-16) scale(1.4)" fill="none" stroke="#e9fcff" stroke-width="1.5">${frost}</g></g>
 <path d="M-94 -48L0 20L94 -48V59H-94Z" fill="url(#fold)"/>
 <path d="M-94 59L-13 0Q0 -7 13 0L94 59Z" fill="url(#paper)" stroke="#cd9965"/>
 ${flap >= 0 ? lid : ''}
 <g opacity="${1 - open}" transform="translate(0,13) scale(${1 - open * 0.7})">
 <circle r="23" cy="3" fill="#71341d" opacity=".55"/><circle r="23" fill="url(#seal)"/>
 <circle r="18" stroke="#ff976a" stroke-width="1.2" fill="#a51a2b"/><g stroke="#ffdd9e" stroke-width="1.7" fill="none">${frost}</g></g>
 <path d="M-95 61Q-95 54 -87 55Q-67 54 -64 58Q-45 54 -36 57Q-26 52 -12 57L-7 61Z M38 61Q44 56 60 57Q63 52 76 56Q86 53 94 58V61Z" fill="#f3fdff"/></g></g>
 ${flakes}
 <ellipse cx="360" cy="396" rx="142" ry="49" fill="url(#night)"/>
 </svg>`)
  frames.push(
    await sharp(bg)
      .composite([{ input: art }, { input: logo, left: 292, top: 380 }])
      .raw()
      .toBuffer(),
  )
}
await sharp(Buffer.concat(frames), {
  raw: { width, height: height * count, channels: 4, pageHeight: height },
})
  .gif({ delay: 60, loop: 0, effort: 5, dither: 0.4, interFrameMaxError: 8 })
  .toFile('assets/welcome.gif')
