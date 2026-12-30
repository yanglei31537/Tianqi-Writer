import { describe, expect, it } from "vitest"
import { joinWebDavPath, normalizeRemotePath, normalizeWebDavEndpoint } from "./webdav-client"

describe("WebDAV path and endpoint normalization", () => {
  it("normalizes endpoint and strips query fragments", () => {
    expect(normalizeWebDavEndpoint(" https://dav.example.com/dav/?x=1#top ")).toBe(
      "https://dav.example.com/dav"
    )
  })

  it("rejects embedded credentials and unsupported protocols", () => {
    expect(() => normalizeWebDavEndpoint("ftp://example.com")).toThrow("http://")
    expect(() => normalizeWebDavEndpoint("https://user:pass@example.com/dav")).toThrow(
      "单独的输入框"
    )
  })

  it("normalizes remote paths without traversal", () => {
    expect(normalizeRemotePath("\\OpenWrite\\小说\\..\\备份")).toBe("/OpenWrite/小说/备份")
    expect(normalizeRemotePath(" ")).toBe("/TianqiWriter")
    expect(joinWebDavPath("/OpenWrite/", "/backups", "a.json")).toBe("/OpenWrite/backups/a.json")
  })
})
