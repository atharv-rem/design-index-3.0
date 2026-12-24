# dist/ is made on your computer by `npm run build`: each file is the whole program, so nothing is installed here.
FROM gcr.io/distroless/nodejs24-debian13:nonroot
ENV NODE_ENV=production
WORKDIR /app
COPY dist/index.mjs dist/refresh.mjs dist/off-switch.mjs ./
CMD ["index.mjs"]
