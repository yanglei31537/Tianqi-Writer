import { describe, expect, it, vi } from "vitest"

vi.mock("../db", () => ({ db: {} }))

import { parseCloudBackup, parseCloudSyncScopes, parseProjectBackupParts } from "./cloud-backup"

describe("cloud backup format", () => {
  it("deduplicates and validates requested scopes", () => {
    expect(parseCloudSyncScopes(["projects", "projects", "memos", "bad"])).toEqual([
      "projects",
      "memos",
    ])
  })

  it("accepts a versioned OpenWrite bundle", () => {
    const backup = parseCloudBackup(
      JSON.stringify({
        app: "OpenWrite",
        createdAt: "2026-08-02T00:00:00.000Z",
        data: {},
        format: "openwrite-cloud-backup",
        scopes: ["projects"],
        version: 1,
      })
    )
    expect(backup.scopes).toEqual(["projects"])
  })

  it("deduplicates and validates current-project backup parts", () => {
    expect(parseProjectBackupParts(["chapters", "materials", "chapters", "other"])).toEqual([
      "chapters",
      "materials",
    ])
  })

  it("rejects unknown backup formats", () => {
    expect(() => parseCloudBackup('{"format":"other","version":1}')).toThrow("不受支持")
  })
})
