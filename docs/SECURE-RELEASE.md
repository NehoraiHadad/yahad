# הפצה יציבה של יחד מ־GitHub

התהליך מייצר את תשעת הקבצים של מהדורה יציבה. המפתח הקיים מסוג P-256 חותם על מסמך העדכון של Windows שמכיל את גיבובי החבילות. הוא אינו תעודת Authenticode. מנגנון העדכון של Linux ממשיך לסמוך על GitHub דרך HTTPS. גם הגנה על חשבונות בעלי הרשאת כתיבה ופרסום חיונית.

## לפני הזנת המפתח

1. הפעילו אימות דו־שלבי לחשבון הבעלים. בדקו למי יש הרשאות כתיבה, ניהול, Actions ופרסום. שמרו עותק גיבוי פרטי ומוצפן של המפתח מחוץ למאגר.
2. תחת [Settings → Rules → Rulesets](https://github.com/NehoraiHadad/yahad/settings/rules) הגדירו כלל פעיל לענף main. דרשו Pull Request, חסמו מחיקה ו־force push והימנעו מחריגי עקיפה. בצוות דרשו גם אישור מאדם אחר וביטול אישורים אחרי שינוי. בדקו במיוחד כל שינוי בזרימות העבודה, בסקריפטי ההפצה ובתלויות. בדיקת התהליך מזהה רק אם GitHub מסמן את הענף כמוגן. בדקו את פרטי הכללים בעצמכם.
3. מזגו את התשתית אחרי סקירת הקוד. ודאו שב־Actions → Stable release הרצת ניסיון על main כשאפשרות הפרסום כבויה מסתיימת בהצלחה. אין צורך במפתח לניסיון.
4. פתחו [Settings → Environments](https://github.com/NehoraiHadad/yahad/settings/environments) וצרו סביבה בשם `production`. תחת Deployment branches and tags בחרו Selected branches and tags. הוסיפו רק Branch בשם `main`, ללא Tag וללא תבניות נוספות.
5. הפעילו Required reviewers ובחרו רק את המשתמש `NehoraiHadad`. בטלו את Allow administrators to bypass configured protection rules ושמרו. אם אותו אדם מפעיל ומאשר, השאירו Prevent self-review כבוי. זו בדיקת אישור נוספת של אותו אדם. אם יש מפעיל נפרד, הפעילו Prevent self-review ותנו לו להפעיל את התהליך.
6. מתוך עותק בדוק של main עם Node 24 הריצו `node .github/release/policy.mjs` כדי לבדוק את ההגדרות הציבוריות. אם הבדיקה נכשלת עצרו לפני הכנסת המפתח. בדקו את הכללים ואת זמינות ה־API. אין ליצור סוד ברמת המאגר כפתרון עוקף.
7. בדקו מקומית את התאמת המפתח הציבורי. הפקודה הבאה מניחה שהמפתח בתיקיית הבית ב־yahad-release-key.

```powershell
node --input-type=module -e "import {committedKey,requireKeyMatches} from './scripts/release-windows.mjs'; import {homedir} from 'node:os'; requireKeyMatches(homedir()+'/yahad-release-key/key.pem',committedKey(process.cwd())); console.log('OK')"
```

8. רק אחרי שהתקבל OK היכנסו ל־production → Environment secrets → Add environment secret. בשדה Name הזינו `YAHAD_RELEASE_PRIVATE_KEY`. בשדה Value הדביקו את כל תוכן key.pem כולל שורות הפתיחה והסיום ומעברי השורות. שמרו ונקו את הלוח. אל תעלו את הקובץ למאגר, לצ׳אט, ל־Actions variables או ל־Repository secrets.

## הפצה

- הכינו Pull Request עם מספר גרסה גבוה מהגרסה היציבה האחרונה. לדוגמה `npm version 0.7.0 --no-git-tag-version --ignore-scripts`. בדקו את package.json ואת package-lock.json. עדכנו את YahadInfrastructureVersion רק אם השתנו קלטי התשתית. ההפצה משתמשת בקוד שכבר מוזג אל main. אין מיזוג אוטומטי של ענפי בטא.
- אחרי שהבדיקות הרלוונטיות עברו, היכנסו ל־[Actions → Stable release](https://github.com/NehoraiHadad/yahad/actions/workflows/release.yml) ובחרו Run workflow על main. סמנו פרסום והקלידו את הגרסה המדויקת בלי v. הפעלה בלי סימון בונה ובודקת בלבד. בקשות משיכה שנוגעות בתשתית ההפצה מפעילות בדיקות ללא פרסום.
- כשמופיע Review deployments ודאו בעצמכם שהריצה היא Stable release בהפעלה ידנית, שהענף הוא main, שה־SHA הוא השינוי שסקרתם, שהגרסה נכונה ושבדיקות ההתקנה עברו. בדקו בסיכום הריצה את גיבובי הקבצים. אשרו production רק אז. אישור מפעיל חתימה ופרסום אוטומטי לכולם.
- כל workflow ב־main שמבקש את סביבת production עשוי לבקש גישה לסוד. אל תאשרו ריצה אחרת או שינוי בלתי צפוי. מנהלי המאגר יכולים לשנות את הגדרות ההגנה. GitHub Secrets אינו מפתח חומרה בלתי ניתן לייצוא.
- `policy.mjs` קורא את הגדרות ההגנה עם האסימון המובנה של הריצה, בהרשאת קריאה בלבד. קריאה בלי הזדהות מוגבלת ל־60 בקשות בשעה לכל כתובת, ונכשלה כך ב־GitHub. אם אי אפשר לקרוא הגדרה, הפרסום נעצר. הלוג של `policy` מראה איך כל הגדרה נקראה; אם אחת מהן נקראה `anonymously`, שלב הפרסום עלול להיעצר גם אחרי אישור.
- אם הריצה נעצרה, בדקו קודם אם נוצרו טיוטה, תג או גרסה חיה. אין החלפה אוטומטית של תג. אחרי פתרון התקלה התחילו Run workflow חדש. Re-run אינו מורשה לחתום. אם יש חשש לחשיפה, בטלו ריצות, הסירו את הסוד ועצרו הפצות עד לתכנון החלפת מפתח שכולל גם את המתקינים הקיימים.
