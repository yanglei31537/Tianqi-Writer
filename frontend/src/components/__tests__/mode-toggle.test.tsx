import { fireEvent, render, screen } from "@testing-library/react"
import type React from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { ModeToggle } from "../mode-toggle"
import { useTheme } from "../theme-provider"

// Mock the theme provider
vi.mock("../theme-provider", () => ({
  useTheme: vi.fn(),
}))

// Mock the UI components
vi.mock("@/components/ui/button", () => ({
  Button: ({ children, ...props }: React.ComponentProps<"button">) => (
    <button {...props}>{children}</button>
  ),
}))

vi.mock("@/components/ui/dropdown-menu", () => ({
  DropdownMenu: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  DropdownMenuTrigger: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  DropdownMenuContent: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  DropdownMenuItem: ({
    children,
    onClick,
  }: {
    children: React.ReactNode
    onClick?: () => void
  }) => (
    <button onClick={onClick} type="button">
      {children}
    </button>
  ),
}))

const TOGGLE_THEME_REGEX = /切换主题/

describe("ModeToggle", () => {
  const mockSetTheme = vi.fn()

  beforeEach(() => {
    vi.clearAllMocks()
    ;(useTheme as ReturnType<typeof vi.fn>).mockReturnValue({
      setTheme: mockSetTheme,
    })
  })

  it("should render theme toggle button", () => {
    render(<ModeToggle />)

    expect(screen.getByRole("button", { name: TOGGLE_THEME_REGEX })).toBeInTheDocument()
  })

  it("should render all theme options", () => {
    render(<ModeToggle />)

    expect(screen.getByText("浅色")).toBeInTheDocument()
    expect(screen.getByText("深色")).toBeInTheDocument()
    expect(screen.getByText("跟随系统")).toBeInTheDocument()
  })

  it.each([
    ["浅色", "light"],
    ["深色", "dark"],
    ["跟随系统", "system"],
  ])("should call setTheme with correct value for %s theme", (themeName, themeValue) => {
    render(<ModeToggle />)

    fireEvent.click(screen.getByText(themeName))
    expect(mockSetTheme).toHaveBeenCalledWith(themeValue)
  })
})
