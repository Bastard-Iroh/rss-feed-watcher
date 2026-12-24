# Specify the base Docker image.
FROM apify/actor-node:22

# Copy package files first for better layer caching.
COPY --chown=myuser:myuser package*.json ./

# Install production dependencies using the committed lockfile.
RUN npm --quiet set progress=false \
    && npm ci --omit=dev --omit=optional \
    && echo "Installed NPM packages:" \
    && (npm list --omit=dev --all || true) \
    && echo "Node.js version:" \
    && node --version \
    && echo "NPM version:" \
    && npm --version

# Copy the rest of the Actor source code.
COPY --chown=myuser:myuser . ./

# Run the Actor.
CMD npm start --silent
