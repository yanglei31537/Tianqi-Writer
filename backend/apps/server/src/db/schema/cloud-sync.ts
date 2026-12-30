import { integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core"
import { user } from "./auth"

/** Per-user WebDAV credentials. Passwords are encrypted with ENCRYPTION_KEY. */
export const webdavSetting = sqliteTable(
  "webdav_setting",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    endpoint: text("endpoint").notNull(),
    username: text("username").notNull().default(""),
    encryptedPassword: text("encrypted_password").notNull(),
    authType: text("auth_type", { enum: ["password", "digest"] })
      .notNull()
      .default("password"),
    remotePath: text("remote_path").notNull().default("/TianqiWriter"),
    lastUploadAt: integer("last_upload_at", { mode: "timestamp" }),
    lastDownloadAt: integer("last_download_at", { mode: "timestamp" }),
    lastSuccessAt: integer("last_success_at", { mode: "timestamp" }),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
  },
  (table) => [uniqueIndex("webdav_setting_user_unique").on(table.userId)]
)
