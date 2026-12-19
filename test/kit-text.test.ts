import { test } from "node:test";
import { strict as assert } from "node:assert";
import { lineMentioned, photoProvided, statedItemQuantity } from "../templates/app-kit/src/text.js";

test("photoProvided recognizes photo wording in text and negative wording wins", () => {
  assert.equal(photoProvided("The fish in box LKO-2 was spoiled, smelled off. Photo attached."), true);
  assert.equal(photoProvided("The yoghurt in LKO-14 was spoiled, photo attached. And the bread was missing."), true);
  assert.equal(photoProvided("Spoiled milk in LKO-17, photo attached, but I'd rather have cash."), true);
  assert.equal(photoProvided("The salad in box LKO-36 was spoiled, photo attached."), true);
  assert.equal(photoProvided("see attached picture"), true);
  assert.equal(photoProvided("The cream in LKO-3 was spoiled. No photo sorry, threw it out."), false);
  assert.equal(photoProvided("No photo, without a picture, I didn't attach anything."), false);
  assert.equal(photoProvided("The fish was spoiled."), false);
});

test("statedItemQuantity reads customer counts and never invents the line quantity", () => {
  const cases: Array<[string, string, number | undefined]> = [
    ["One meal (the chicken tagine) was missing from my box LKO-1. 12.50 please.", "chicken tagine", 1],
    ["The fish in box LKO-2 was spoiled, smelled off. Photo attached.", "fish pie", undefined],
    ["Our office order LKO-6 was missing two lunches, 2 x 9.50.", "office lunch", 2],
    ["A meal was missing from my box LKO-26, 12.50 please.", "meal", 1],
    ["Two meals missing from LKO-13 (2 x 12.50).", "meal", 2],
    ["Three meals missing from LKO-21 (3 x 12.50).", "meal", 3],
    ["Two meals missing from LKO-22 (2 x 9.00).", "meal", 2],
    ["The yoghurt in LKO-14 was spoiled, photo attached. And the bread was missing.", "yoghurt", undefined],
    ["The yoghurt in LKO-14 was spoiled, photo attached. And the bread was missing.", "bread", undefined],
    ["LKO-20 missing the soup. 8.00.", "soup", undefined],
    ["Missing dessert in LKO-11 again, refund 4.00 please.", "dessert", undefined],
    ["Refund 6.00 for the missing sides in LKO-12.", "sides", undefined],
  ];
  for (const [text, item, expected] of cases) {
    assert.equal(statedItemQuantity(text, item), expected, `${item} in ${text}`);
  }
});

test("lineMentioned matches a shorter customer word to its unique fitting line", () => {
  assert.equal(lineMentioned("The fish in box LKO-2 was spoiled.", "fish pie"), true);
  assert.equal(lineMentioned("Our office order LKO-6 was missing two lunches.", "office lunch"), true);
  assert.equal(lineMentioned("The salad in box LKO-36 was spoiled.", "salad"), true);
  assert.equal(lineMentioned("One meal was missing.", "chicken tagine"), false);
});
