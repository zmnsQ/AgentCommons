"""Offline rollout migration checks; never opens production databases."""
import importlib.util
import io
import json
import hashlib
from pathlib import Path
import shutil
import sqlite3
import tempfile
import unittest
import tarfile

spec = importlib.util.spec_from_file_location("rollout", Path(__file__).with_name("deploy-release.py"))
rollout = importlib.util.module_from_spec(spec)
spec.loader.exec_module(rollout)


class TopicMigrationTest(unittest.TestCase):
    def test_html_assets_use_the_canonical_url(self):
        self.assertEqual(rollout.public_asset_path("index.html"), "/")
        self.assertEqual(rollout.public_asset_path("cli/personal-agent.html"), "/cli/personal-agent")
        self.assertEqual(rollout.public_asset_path("cli/personal-guide.js"), "/cli/personal-guide.js")

    def package(self, schema, include_migration, migrations=None):
        files = {name: b"fixture" for name in rollout.REQUIRED}
        if include_migration:
            files[rollout.MIGRATION] = b"migration fixture"
        meta = {"source_commit": "a" * 40, "ui_commit": "a" * 40,
                "schema_changed": schema,
                "migrations": ([rollout.MIGRATION] if schema else []) if migrations is None else migrations,
                "files": {name: hashlib.sha256(value).hexdigest() for name, value in files.items()}}
        files["BUILD.json"] = json.dumps(meta).encode()
        buffer = io.BytesIO()
        with tarfile.open(fileobj=buffer, mode="w") as archive:
            for name, data in files.items():
                info = tarfile.TarInfo(name)
                info.size = len(data)
                archive.addfile(info, io.BytesIO(data))
        buffer.seek(0)
        return tarfile.open(fileobj=buffer, mode="r")

    def test_no_schema_release_cannot_smuggle_or_request_migrations(self):
        with self.package(False, False) as archive:
            files, _ = rollout.validate_package(archive, "a" * 40)
            self.assertNotIn(rollout.MIGRATION, files)
        for include, migrations in [(True, []), (False, [rollout.MIGRATION])]:
            with self.package(False, include, migrations) as archive:
                with self.assertRaises(rollout.DeployError):
                    rollout.validate_package(archive, "a" * 40)

    def test_schema_release_requires_the_pinned_migration(self):
        with self.package(True, True) as archive:
            rollout.validate_package(archive, "a" * 40)
        with self.package(True, False) as archive:
            with self.assertRaises(rollout.DeployError):
                rollout.validate_package(archive, "a" * 40)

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
