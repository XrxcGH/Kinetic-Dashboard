// GitHub's computers, the Intel Macs above all, are several times slower than a laptop: time limits are wider there.
export const limitMs = (ms) => (process.env.CI ? ms * 5 : ms);
