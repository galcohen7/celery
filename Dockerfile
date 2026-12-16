# Celery — אימג' להרצת השרת בקונטיינר.
#
# slim ולא alpine: ה-engine של Prisma צריך OpenSSL ו-glibc, ועל alpine
# (musl) זה דורש התאמות. ב-slim מספיק להתקין openssl.
FROM node:22-slim

RUN apt-get update \
 && apt-get install -y --no-install-recommends openssl \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# קודם רק קבצי התלויות: כל עוד package*.json והסכימה לא השתנו,
# Docker משתמש בשכבה השמורה ולא מריץ npm ci מחדש בכל שינוי קוד.
COPY package.json package-lock.json ./
COPY prisma ./prisma
RUN npm ci --omit=dev && npx prisma generate

COPY src ./src
COPY public ./public

ENV NODE_ENV=production \
    PORT=4000
EXPOSE 4000

# לא מריצים כ-root: אם מישהו פורץ לתהליך, אין לו הרשאות על הקונטיינר.
USER node

# יוצר או מעדכן את הטבלאות לפי הסכימה (כמו ב-render.yaml), ואז מפעיל את השרת.
CMD ["sh", "-c", "npx prisma db push --skip-generate && node src/server.js"]
