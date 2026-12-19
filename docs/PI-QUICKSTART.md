# התקנה ראשונה — Raspberry Pi 4/5, ARM64, Raspberry Pi OS Lite (Debian 13 Trixie)

מדריך קצר להתקנה נקייה של ״יחד״ 0.8.0 על Raspberry Pi חדש. ההתקנה כולה נעשית בפקודה אחת של המתקין המודרך (`deploy/install.py`); המדריך המלא והמקור לכל הכללים נמצא ב־[INSTALL.md](INSTALL.md). לא מתקינים מהמקור, לא בונים על ה־Pi וה־Pi לא צריך חשבון GitHub או token.

הכול נשאר ברשת הביתית. המתקין אינו משנה ראוטר או firewall; את הכתובת הפרטית של ה־Pi קובעים (DHCP reservation) ומשאירים אותו דלוק וער, ללא port forwarding.

## 1. דרישות מוקדמות

נדרש: 64 ביט, systemd, Node **24** (מתקין מסרב לכל מייג׳ור אחר), npm, Python 3, OpenSSL ו־Caddy. את אלה המתקין **אינו** מתקין; הוא רק בודק אותם ועוצר לפני כל שינוי אם משהו חסר.

```bash
sudo apt-get update
sudo apt-get -y full-upgrade
sudo apt-get install -y curl ca-certificates xz-utils unzip python3 openssl caddy
sudo systemctl disable --now caddy.service
```

השורה האחרונה נדרשת כי ״יחד״ מפעיל שירות משלו, `yachad-web.service`, על Caddy עם TLS פנימי; אתר ברירת המחדל של חבילת Caddy רק תופס פורט. המתקין דורש פורט 443 פנוי על הכתובת הפרטית.

### Node 24

ה־CI של הריפו (`.github/workflows/linux-update.yml`, `tests/linux/install-node.sh`) מתקין Node `v24.22.2` ל־arm64 תחת `/usr/local` ומאמת sha256; אותה שיטה כאן. אפשר גם כל 24.x אחר מ־nodejs.org, אך אז יש לאמת את הארכיון מול `SHASUMS256.txt` הרשמי של אותה גרסה. חשוב ש־`node` יהיה זמין לשירותי מערכת (לכן `/usr/local/bin`), לא רק במעטפת של משתמש.

```bash
cd "$(mktemp -d)"
V=v24.22.2
curl --fail --location --remote-name "https://nodejs.org/dist/$V/node-$V-linux-arm64.tar.xz"
echo "eb187837a2230d4047161ac0be008584e16b46f726e9c9490ee35dc6b17d9ba8  node-$V-linux-arm64.tar.xz" | sha256sum --check --strict -
sudo tar -xJf "node-$V-linux-arm64.tar.xz" -C /usr/local --strip-components=1 --no-same-owner
node --version; npm --version
```

רק אחרי `OK` ממשיכים. אם כבר מותקן Node אחר על המכשיר, בודקים מה משתמש בו לפני ההחלפה.

### Docker (רק ל־WhatsApp אמיתי)

הקישור ל־WhatsApp רץ על WAHA (GOWS) בקונטיינר Docker (`deploy/waha.compose.yaml`, פורט 3100 על loopback בלבד). מוסיפים `--install-docker` לפקודת ההתקנה: אם Docker לא קיים, המתקין שואל אישור ומתקין מ־apt את `docker.io` ו־Compose גרסה 2 (ב־Debian 13: `docker.io`, `docker-cli`, `docker-compose`) ומפעיל את השירות באתחול. אם Docker כבר קיים הוא נבדק בלבד ולא משתנה. **אין** להוסיף את משתמש השירות (או את המשתמש שלכם) לקבוצת `docker`: המתקין רץ כ־root והעדכונים מנוהלים על ידי שירות העדכון של root.

מקום פנוי: לפחות 4 GiB ב־`/opt` וב־`/var/lib` עם WhatsApp, 1 GiB להדגמה, בתוספת מדיה וגיבויים. פורטים 443 (על הכתובת הפרטית), 3000 ו־3100 (loopback) חייבים להיות פנויים.

## 2. הורדה והתקנה

מורידים את `yachad-app.zip` מה־Release היציב (אותו קובץ מופיע ב־Release 0.8.0 עם `yachad-release.json`). הארכיון אינו כולל תיקייה עליונה, ולכן מחלצים לתיקייה ריקה חדשה, כמשתמש הרגיל:

```bash
mkdir -p ~/yahad-install && cd ~/yahad-install
curl --fail --location --remote-name https://github.com/NehoraiHadad/yahad/releases/download/v0.8.0/yachad-app.zip
unzip yachad-app.zip
```

בדיקה מקדימה, ללא שינויים במערכת:

```bash
python3 deploy/install.py --check-only
```

ההתקנה עצמה, מטרמינל מקומי אינטראקטיבי (`sudo`; לא דרך צינור או סקריפט ללא tty). `IP` היא כתובת IPv4 פרטית של ה־Pi, בלי נתיב:

```bash
sudo python3 deploy/install.py --origin https://IP --whatsapp --install-docker
```

- בלי `--whatsapp --install-docker` מתקבלת התקנת **הדגמה** (מתאם מדומה), ואין להחליף אחר כך את אותו מאגר נתונים בין מדומה לאמיתי.
- המתקין מציג אזהרה על חיבור WhatsApp לא רשמי ושואל `Continue? [y/N]`. הוא גם מציין שהתקנה חדשה סומכת על Releases יציבים של `NehoraiHadad/yahad` ב־HTTPS מאומת לקוד העדכון של root; אין חתימה נפרדת.
- הוא יוצר את המשתמשים `yachad` ו־`yachad-update`, קבצי release בבעלות root, מפתח וגיבוי, ושירותים: `yachad.service`, `yachad-web.service` ובקרי העדכון (timer ו־path).
- בסוף מודפס **קישור הקמה פרטי בתוקף 15 דקות**, וההתקנה ממשיכה לגיבוי מוצפן, בדיקת שחזור והפעלת עדכונים. הסימן להצלחה הוא `COMPLETE`.

אם ההתקנה נקטעה, מריצים שוב את אותה פקודה מאותה תיקייה; אין למחוק מפתחות או נתונים כדי לנסות מחדש.

## 3. הגדרה ראשונה בדפדפן

1. פותחים את קישור ההקמה מהטרמינל (`https://IP/#setup=...`) בדפדפן. עד שהתעודה מהימנה (סעיף 4) יופיעה אזהרת TLS; אין לעקוף אותה במכשירים של הילדים.
2. יוצרים את ההורה הראשון. ההורה נכנס אוטומטית, ומוסיף ילדים; לילדים חדשים אין הרשאה לאף קבוצה עד שההורה מאשר.
3. בהתקנת WhatsApp: במסך החיבור של ההורה לוחצים על קישור החשבון, ומציג קוד QR. סורקים אותו מהטלפון (WhatsApp, מכשירים מקושרים). אם פג תוקף הקוד, לוחצים שוב. אחר כך מאשרים שיחות לילדים.

## 4. HTTPS ואמון בתעודה

התעודה מונפקת על ידי ה־CA הפנימי של Caddy. מעבירים **רק** את התעודה הציבורית, `/var/lib/caddy/.local/share/caddy/pki/authorities/local/root.crt`, לכל מכשיר שמשתמש ב־״יחד״ ומתקינים אותה כתעודת CA בהגדרות האבטחה של המכשיר (באייפד: אחר כך מפעילים אמון מלא ב־Certificate Trust Settings). משווים fingerprint:

```bash
sudo openssl x509 -in /var/lib/caddy/.local/share/caddy/pki/authorities/local/root.crt -noout -fingerprint -sha256
```

לעולם לא מעבירים את המפתח הפרטי של ה־CA. שומרים את תיקיית הנתונים של Caddy כדי ש־CA לא יוחלף. הקלטת הודעות קוליות דורשת דפדפן עדכני (ראו [INSTALL.md](INSTALL.md)).

## 5. עדכונים

התקנה חדשה מפעילה אוטומטית עדכון ל־Releases יציבים: שירות העדכון (root) בודק פעם בחמש דקות (`yachad-update.timer`), מוריד `yachad-release.json` ו־`yachad-app.zip` מהריפו הקבוע, מאמת גודל ו־hash, מגבה, מעדכן ומאמת בריאות. ההורה המיועד יכול במסך העדכונים לבדוק עכשיו, להתקין, ולעבור בין מצב אוטומטי להתראה. עדכוני שגרה **לא** מבצעים באמצעות הרצה חוזרת של המתקין.

## 6. בדיקת בריאות

```bash
curl --fail http://127.0.0.1:3000/health/ready
systemctl status yachad yachad-web --no-pager
systemctl list-timers 'yachad*'
```

התשובה אמורה להכיל `ok: true`, את הגרסה (0.8.0) ואת גרסת הסכמה. הנתיב `/health/*` זמין רק על loopback; Caddy מחזיר עליו 404 ברשת. בודקים גם reboot: כל השירותים עולים, וגישה מהטאבלט נשמרת.

הגיבויים המקומיים מוגבלים ל־7 עותקים ול־7 ימים, ואובדים יחד עם כרטיס ה־SD; גיבוי נפרד מחוץ למכשיר נשאר החלטה שלכם, וכרך WAHA לא נכלל בגיבוי של ״יחד״ ויש להגן עליו בנפרד.
