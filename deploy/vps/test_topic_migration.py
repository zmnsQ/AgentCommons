"""Offline rollout migration checks; never opens production databases."""
import importlib.util
from pathlib import Path
import shutil
import sqlite3
import tempfile
import unittest

spec = importlib.util.spec_from_file_location("rollout", Path(__file__).with_name("deploy-release.py"))
rollout = importlib.util.module_from_spec(spec)
spec.loader.exec_module(rollout)


class TopicMigrationTest(unittest.TestCase):
    def test_preserves_tasks_retries_and_leaves_other_migrations_alone(self):
        with tempfile.TemporaryDirectory(prefix="commons-topic-migration-") as temp:
            root = Path(temp)
            migration = root / rollout.MIGRATION
            migration.parent.mkdir(parents=True)
            shutil.copyfile(Path(__file__).resolve().parents[2] / rollout.MIGRATION, migration)
            db = root / "v3/d1/test.sqlite"
            db.parent.mkdir(parents=True)
            with sqlite3.connect(db) as connection:
                connection.executescript("CREATE TABLE channel_tasks(id INTEGER PRIMARY KEY,channel_slug TEXT,updated_at INTEGER); CREATE TABLE d1_migrations(id INTEGER PRIMARY KEY,name TEXT UNIQUE); INSERT INTO d1_migrations(name) VALUES('0054_channel_mcp_security.sql'); INSERT INTO channel_tasks VALUES(1,'check',1);")
            rollout.migrate_topics(root, root)
            rollout.migrate_topics(root, root)
            with sqlite3.connect(db) as connection:
                self.assertEqual(connection.execute("SELECT * FROM channel_tasks").fetchall(), [(1, "check", 1, None)])
                self.assertEqual(connection.execute("SELECT COUNT(*) FROM d1_migrations WHERE name='0056_conversation_task_scope.sql'").fetchone()[0], 1)
                self.assertEqual(connection.execute("SELECT COUNT(*) FROM d1_migrations WHERE name LIKE '0055%'").fetchone()[0], 0)
            migration.write_text("DROP TABLE channel_tasks;")
            with self.assertRaises(rollout.DeployError):
                rollout.migrate_topics(root, root)


if __name__ == "__main__":
    unittest.main()
