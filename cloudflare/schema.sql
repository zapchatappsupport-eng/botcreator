CREATE TABLE IF NOT EXISTS ai_conversations (
  telegram_user_id TEXT PRIMARY KEY NOT NULL,
  messages_json TEXT NOT NULL DEFAULT '[]',
  updated_at INTEGER NOT NULL
);
