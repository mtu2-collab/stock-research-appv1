/**
 * This file encapsulates deterministic and randomized delays so source-specific rate limiting stays explicit and easy to audit instead of being sprinkled through the fetch logic as ad hoc sleeps.
 */

function delay(milliseconds) {
  return new Promise((resolve) => {
    setTimeout(resolve, milliseconds);
  });
}

async function delayRandom(minMilliseconds, maxMilliseconds) {
  const randomMilliseconds =
    Math.floor(Math.random() * (maxMilliseconds - minMilliseconds + 1)) + minMilliseconds;

  await delay(randomMilliseconds);

  return randomMilliseconds;
}

module.exports = {
  delay,
  delayRandom
};
