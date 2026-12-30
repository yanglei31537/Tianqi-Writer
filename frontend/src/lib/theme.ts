import themes from "@/routes/dashboard/themes.json" with { type: "json" }

export interface Theme {
  colors: {
    light: Record<string, string>
    dark: Record<string, string>
  }
  description: string
  id: string
  name: string
}

export const availableThemes: Theme[] = themes

/** The built-in look defined in index.css; choosing it removes any palette override. */
export const BUILT_IN_THEME = "openwrite"
const THEME_STORAGE_KEY = "openwrite-color-theme"

export function getCurrentTheme(): string {
  return localStorage.getItem(THEME_STORAGE_KEY) || BUILT_IN_THEME
}

export function applyTheme(themeId: string): void {
  const root = document.documentElement
  const theme = availableThemes.find((t) => t.id === themeId)

  // Clear the previous palette first so switching back to the built-in look works.
  for (const palette of availableThemes) {
    for (const property of Object.keys(palette.colors.light)) {
      root.style.removeProperty(property)
    }
  }

  if (theme) {
    const colors = theme.colors[root.classList.contains("dark") ? "dark" : "light"]
    for (const [property, value] of Object.entries(colors)) {
      root.style.setProperty(property, value)
    }
  }

  localStorage.setItem(THEME_STORAGE_KEY, theme ? themeId : BUILT_IN_THEME)
  window.dispatchEvent(new CustomEvent("theme-changed", { detail: { themeId } }))
}

export function initializeTheme(): void {
  const savedTheme = getCurrentTheme()
  applyTheme(savedTheme)

  // Listen for dark mode changes and reapply theme
  const observer = new MutationObserver((mutations) => {
    for (const mutation of mutations) {
      if (mutation.type === "attributes" && mutation.attributeName === "class") {
        // Dark mode changed, reapply current theme
        const currentTheme = getCurrentTheme()
        applyTheme(currentTheme)
      }
    }
  })

  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["class"],
  })
}
