import migration0000 from "./migrations/0000_initial_project_schema.sql" with { type: "text" }
import migration0001 from "./migrations/0001_cold_thaddeus_ross.sql" with { type: "text" }
import migration0002 from "./migrations/0002_overconfident_living_tribunal.sql" with {
  type: "text",
}
import migration0003 from "./migrations/0003_messy_nico_minoru.sql" with { type: "text" }
import migration0004 from "./migrations/0004_thankful_ben_urich.sql" with { type: "text" }
import migration0005 from "./migrations/0005_parched_red_ghost.sql" with { type: "text" }
import migration0006 from "./migrations/0006_brief_ares.sql" with { type: "text" }
import migration0007 from "./migrations/0007_next_warlock.sql" with { type: "text" }
import migration0008 from "./migrations/0008_simple_iron_man.sql" with { type: "text" }
import migration0009 from "./migrations/0009_ai_writing_memory.sql" with { type: "text" }
import migration0010 from "./migrations/0010_ai_skills.sql" with { type: "text" }
import migration0011 from "./migrations/0011_novel_workspace.sql" with { type: "text" }
import migration0012 from "./migrations/0012_ai_agent_checkpoints.sql" with { type: "text" }
import migration0013 from "./migrations/0013_webdav_cloud_sync.sql" with { type: "text" }
import migration0014 from "./migrations/0014_content_revision.sql" with { type: "text" }
import migration0015 from "./migrations/0015_writing_stats.sql" with { type: "text" }
import migration0016 from "./migrations/0016_sensitive_lexicon.sql" with { type: "text" }
import migration0017 from "./migrations/0017_entity_aliases.sql" with { type: "text" }
import migration0018 from "./migrations/0018_before_replace.sql" with { type: "text" }
import migration0019 from "./migrations/0019_materials.sql" with { type: "text" }
import migration0020 from "./migrations/0020_project_trash.sql" with { type: "text" }

export const localMigrations = [
  ["0000_initial_project_schema.sql", migration0000],
  ["0001_cold_thaddeus_ross.sql", migration0001],
  ["0002_overconfident_living_tribunal.sql", migration0002],
  ["0003_messy_nico_minoru.sql", migration0003],
  ["0004_thankful_ben_urich.sql", migration0004],
  ["0005_parched_red_ghost.sql", migration0005],
  ["0006_brief_ares.sql", migration0006],
  ["0007_next_warlock.sql", migration0007],
  ["0008_simple_iron_man.sql", migration0008],
  ["0009_ai_writing_memory.sql", migration0009],
  ["0010_ai_skills.sql", migration0010],
  ["0011_novel_workspace.sql", migration0011],
  ["0012_ai_agent_checkpoints.sql", migration0012],
  ["0013_webdav_cloud_sync.sql", migration0013],
  ["0014_content_revision.sql", migration0014],
  ["0015_writing_stats.sql", migration0015],
  ["0016_sensitive_lexicon.sql", migration0016],
  ["0017_entity_aliases.sql", migration0017],
  ["0018_before_replace.sql", migration0018],
  ["0019_materials.sql", migration0019],
  ["0020_project_trash.sql", migration0020],
] as const
