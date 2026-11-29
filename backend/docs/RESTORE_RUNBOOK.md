# Runbook: تجربة الاسترجاع محليًا (من غير ما نلمس الإنتاج)

اتنفّذ بنجاح يوم 29/11/2026 على قاعدة dev محلية فيها `seed:dev` + `seed:demo` (45 يوم بيانات). كل حاجة على `127.0.0.1` بس.
التفاصيل والحواجز الكاملة في `BACKUP_AND_RECOVERY.md`.

## النتيجة

| الفحص | النتيجة |
|---|---|
| `pnpm backup` (pg_dump 17 + فهرس + sha256) | ✅ 6.3 ميجابايت، 679 عنصر |
| تشفير gpg AES-256 زي الـworkflow ← بصمة ← فك تشفير | ✅ الملف المفكوك مطابق للأصل (sha256) |
| `pnpm restore-drill` على سيرفر مؤقت + مقارنة دقيقة بالأصل | ✅ 20 مقياس متطابق، القيود متزنة، الـmigrations محدّثة (26) |
| `pg_restore` يدوي في قاعدة باسم + `verify-restore.sql` | ✅ exit 0، من غير أي خطأ |
| مقارنة كل الجداول (عدد الصفوف + hash للمحتوى) | ✅ 94 جدول، 118,945 صف، **متطابقين 100%** |

## المتطلبات

* Docker + `postgres:17`. الـclient لازم يكون 17 (`pg_dump --version`). لو الـclient المحلي أقدم، شغّل `pg_dump`/`pg_restore`/`psql` من image الـ`postgres:17` (`docker run --rm --network host ...`).
* قاعدة dev محلية: `pnpm db:up && pnpm migrate && pnpm seed:dev && pnpm seed:demo` (الـseed بيرفض أي قاعدة مش محلية).

## الخطوات

```bash
cd backend
W=$(mktemp -d); chmod 700 "$W"
SRC=postgresql://postgres:test123@127.0.0.1:5432/satamoni_neo

# 1) نسخة احتياطية من قاعدة الـdev المحلية
DATABASE_URL=$SRC BACKUP_DIR=$W pnpm backup
DUMP=$(ls "$W"/*.dump)

# 2) تشفير زي الـworkflow بمفتاح تجريبي مؤقت (مش بيتطبع)
export BACKUP_ENCRYPTION_KEY="$(openssl rand -base64 48)"
printf '%s' "$BACKUP_ENCRYPTION_KEY" | gpg --batch --yes --pinentry-mode loopback --passphrase-fd 0 --symmetric --cipher-algo AES256 -o "$DUMP.gpg" "$DUMP"
(cd "$W" && sha256sum "$(basename "$DUMP").gpg" > "$(basename "$DUMP").gpg.sha256")

# 3) تحقق من البصمة + فك التشفير
pnpm exec ts-node scripts/backup/verify-encrypted-backup.ts "$DUMP.gpg" --decrypt-to "$W/restore.dump"
cmp <(sha256sum < "$DUMP") <(sha256sum < "$W/restore.dump") && echo "decrypted == original"
unset BACKUP_ENCRYPTION_KEY

# 4) سيرفر Postgres 17 مؤقت وفاضي على 55432
export RESTORE_PGPASS="$(openssl rand -hex 16)"
docker run -d --name satamoni-restore-test -e POSTGRES_PASSWORD="$RESTORE_PGPASS" -p 127.0.0.1:55432:5432 postgres:17
until docker exec satamoni-restore-test pg_isready -U postgres -q; do sleep 1; done
docker exec satamoni-restore-test psql -U postgres -Atc "select datname from pg_database where not datistemplate"   # المتوقع: postgres بس

# 5) تمرين الاسترجاع الرسمي مع مقارنة دقيقة بالأصل المحلي
RESTORE_DRILL_DATABASE_URL="postgresql://postgres:${RESTORE_PGPASS}@127.0.0.1:55432/postgres" \
RESTORE_DRILL_COMPARE_SOURCE_URL=$SRC \
  pnpm restore-drill --backup="$W/restore.dump"          # لازم يطلع: النتيجة النهائية: نجاح ✓

# 6) استرجاع يدوي في قاعدة باسم + فحوصات القراءة فقط
docker exec satamoni-restore-test createdb -U postgres satamoni_restore_check
docker exec -i satamoni-restore-test pg_restore --no-owner --no-privileges -U postgres -d satamoni_restore_check < "$W/restore.dump"
docker exec -i satamoni-restore-test psql -U postgres -d satamoni_restore_check < scripts/backup/verify-restore.sql

# 7) مطابقة كل الجداول: عدد الصفوف + hash للمحتوى (المتوقع: diff فاضي)
Q="select string_agg(format('select %L as t, count(*) as n, md5(coalesce(string_agg(md5(x::text), '''' order by md5(x::text)), '''')) as h from %I.%I x', tablename, schemaname, tablename), ' union all ') from pg_tables where schemaname='public'"
SQL=$(PGPASSWORD=test123 psql -h 127.0.0.1 -U postgres -d satamoni_neo -Atc "$Q")
diff <(PGPASSWORD=test123 psql -h 127.0.0.1 -U postgres -d satamoni_neo -AtF'|' -c "$SQL order by 1") \
     <(docker exec -i satamoni-restore-test psql -U postgres -d satamoni_restore_check -AtF'|' -c "$SQL order by 1") \
  && echo "ALL TABLES IDENTICAL"

# 8) تنظيف
docker rm -f satamoni-restore-test
shred -u "$W/restore.dump"; rm -rf "$W"
unset RESTORE_PGPASS
```

## لما نسخة الإنتاج تشتغل

نفس الخطوات 3 لـ8، بس الملف هو الـartifact `*.dump.gpg` + `.sha256` من الـrun، والمفتاح الحقيقي بيتقري بـ`read -rs BACKUP_ENCRYPTION_KEY`
(من الـpassword manager، مش من أمر ولا history)، و**من غير** `RESTORE_DRILL_COMPARE_SOURCE_URL` و**من غير** الخطوة 7 (مفيش اتصال بالإنتاج من جهازك).
الـrestore drill جوّه الـworkflow بيعمل المقارنة بالقاعدة الحية لوحده.
