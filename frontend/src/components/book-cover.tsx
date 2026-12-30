import { useState } from "react"
import { BASE_URL } from "@/lib/api/base"
import { cn } from "@/lib/utils"
import "./book-cover.css"

const localCover = /^(?:data:image\/|blob:|\/(?![\\/]))/i

const palettes = [
  ["#142b51", "#4777a6", "#ffd3a0", "#21476b", "#132c4c", "#fff1cb"],
  ["#853e30", "#d7855c", "#ffdda1", "#974739", "#552930", "#fff0bd"],
  ["#133f47", "#51918d", "#ede4bd", "#1a555a", "#0d343f", "#ffefbf"],
  ["#183248", "#547d92", "#ffc5a4", "#375565", "#162c3a", "#ffe6ca"],
  ["#584029", "#ad8050", "#f9e1a6", "#765538", "#423225", "#fff0bf"],
  ["#154372", "#3888bc", "#c9e8ed", "#145787", "#133858", "#fff3da"],
]

const projectTypeLabels: Record<string, string> = {
  novel: "长篇小说",
  trilogy: "三部曲",
  series: "系列作品",
  short_story_collection: "短篇小说集",
  graphic_novel: "图像小说",
  screenplay: "剧本",
}

export function editionLabel(type: string) {
  return projectTypeLabels[type] ?? type
}

function bookPalette(title: string) {
  let hash = 0
  for (const character of title) {
    hash = (hash * 31 + (character.codePointAt(0) ?? 0)) % 100_003
  }
  return hash % palettes.length
}

function Landscape({ palette }: { palette: number }) {
  const [, , , hills, ink, light] = palettes[palette]
  const mirrored = palette % 2 === 1
  return (
    <svg aria-hidden="true" className="absolute inset-0 size-full" viewBox="0 0 160 232">
      <g transform={mirrored ? "translate(160 0) scale(-1 1)" : undefined}>
        <circle cx="109" cy="135" fill={light} r="18" />
        <circle cx="109" cy="135" fill="none" opacity=".5" r="23" stroke={light} strokeWidth=".6" />
        <path
          d="M0 158 21 145 32 147 43 140 56 144 74 132 106 154 126 144 135 146 160 131V175H0Z"
          fill={hills}
          opacity=".34"
        />
        <path
          d="M0 129 30 140 45 150 68 155 79 162 109 169H0Z M160 143 144 151 136 152 121 161 92 169H160Z"
          fill={hills}
          opacity=".77"
        />
        <path d="M0 153 Q30 150 50 164L84 170H0Z M160 159 134 162 119 170H160Z" fill={ink} />
        <path d="M0 170H160V232H0Z" fill={hills} />
        <path
          d="M0 170H160 M7 177H66 M93 173H120 M100 176H113 M92 179H121 M98 183H111 M105 187H116 M76 196H125 M10 190H43 M63 181H81 M131 174H155"
          fill="none"
          opacity=".62"
          stroke={light}
          strokeWidth=".8"
        />
        <path
          d="M0 181Q37 186 55 211L118 232H0Z M160 187 139 199 119 203 97 216 65 222 41 232H160Z"
          fill={ink}
        />
        <path d="M62 189h22l-4 3H66Z M73 172v15H62Z" fill={light} />
        <path d="M75 176v11h6Z" fill={light} opacity=".75" />
        <path
          d="M37 122q4-1 7 3 2-5 7-6m8-6q4 0 5 2 2-4 6-4m-13 16q2 0 4 2 1-3 4-4"
          fill="none"
          stroke={ink}
          strokeLinecap="round"
          strokeWidth="1.2"
        />
      </g>
    </svg>
  )
}

function NightSky({ palette }: { palette: number }) {
  const [, , , hills, ink, light] = palettes[palette]
  return (
    <svg aria-hidden="true" className="absolute inset-0 size-full" viewBox="0 0 160 232">
      <g fill={light}>
        <path d="M77 111a25 25 0 1 0 32 31 28 28 0 1 1-32-31" />
        <path d="M101 103l2 7 7 2-7 2-2 7-2-7-7-2 7-2Zm-59 19 1 4 4 1-4 1-1 4-1-4-4-1 4-1Zm84 15 1 4 4 1-4 1-1 4-1-4-4-1 4-1Z" />
        <circle cx="30" cy="143" r="1.1" />
        <circle cx="90" cy="126" r="1.3" />
        <circle cx="61" cy="100" r="1" />
        <circle cx="136" cy="112" r="1" />
        <circle cx="120" cy="99" r=".7" />
      </g>
      <path d="M0 162Q37 137 75 176T160 155V232H0Z" fill={hills} opacity=".48" />
      <path d="M0 192C82 201 89 148 160 157V232H0Z" fill={hills} />
      <path d="M0 166C60 153 102 218 160 179V232H0Z" fill={ink} />
      <g fill="none" opacity=".6" stroke={light} strokeWidth=".65">
        <path d="M0 173C56 155 106 236 160 190 M0 179C56 161 106 242 160 196 M0 185C56 167 106 248 160 202 M0 191C56 173 106 254 160 208" />
        <path d="M0 206Q58 220 94 183T160 165M0 212Q58 226 94 189T160 171M0 218Q58 232 94 195T160 177" />
      </g>
    </svg>
  )
}

export function BookCover({
  title,
  image,
  edition,
  palette = bookPalette(title),
}: {
  title: string
  image?: string | null
  edition?: string
  palette?: number
}) {
  const [failed, setFailed] = useState<string>()
  const [top, sky, horizon, water, bottom, gold] = palettes[palette]
  const cover = image && image !== failed && localCover.test(image) ? image : undefined
  return (
    <span
      aria-hidden="true"
      className={cn("shelf-jacket", !cover && "shelf-cloth")}
      style={{
        background: `linear-gradient(170deg, ${top} 4%, ${sky} 47%, ${horizon} 71%, ${water} 75%, ${bottom})`,
      }}
    >
      {cover ? (
        // biome-ignore lint/a11y/noNoninteractiveElementInteractions: Recover from a missing image, without any interaction.
        <img
          alt=""
          className="size-full object-cover"
          height="232"
          loading="lazy"
          onError={() => setFailed(cover)}
          src={cover.startsWith("/api/projects/") ? BASE_URL + cover : cover}
          width="160"
        />
      ) : (
        <>
          {palette % 3 === 0 ? <NightSky palette={palette} /> : <Landscape palette={palette} />}
          <span
            className="absolute inset-y-[6%] right-[7%] left-[11%] border border-current/40"
            style={{ color: gold }}
          />
          {title ? (
            <span className="absolute top-[12%] right-[10%] left-[14%] flex flex-col items-center text-center">
              <span className="mb-[5cqw] text-[6cqw] tracking-[.28em]" style={{ color: gold }}>
                {edition}
              </span>
              <span
                className={cn(
                  "line-clamp-2 break-all font-bold font-serif text-white leading-[1.4] tracking-[.07em] [text-wrap:balance]",
                  title.length > 10 ? "text-[9cqw]" : "text-[12cqw]"
                )}
              >
                {title}
              </span>
            </span>
          ) : (
            <svg
              aria-hidden="true"
              className="absolute top-[14%] left-[34%] w-[36%]"
              fill="none"
              stroke={gold}
              viewBox="0 0 48 48"
            >
              <circle cx="24" cy="24" r="21" strokeWidth=".65" />
              <path
                d="M24 8C24 19 19 24 8 24 19 24 24 29 24 40 24 29 29 24 40 24 29 24 24 19 24 8Z"
                fill={gold}
              />
            </svg>
          )}
        </>
      )}
    </span>
  )
}

export function EmptyShelfArt() {
  return (
    <div aria-hidden="true" className="relative mb-9 h-[186px] w-[260px] max-w-full">
      <div className="absolute bottom-0 left-4 w-[41%] -rotate-[16deg]">
        <BookCover palette={2} title="" />
      </div>
      <div className="absolute right-4 bottom-0 w-[41%] rotate-[16deg]">
        <BookCover palette={1} title="" />
      </div>
      <div className="absolute bottom-1 left-1/2 w-[48%] -translate-x-1/2">
        <BookCover palette={0} title="" />
      </div>
    </div>
  )
}
