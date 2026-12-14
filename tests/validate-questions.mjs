import assert from 'node:assert/strict';
import { CATEGORIES, QUESTIONS } from '../www/questions.js';

assert.equal(CATEGORIES.length, 4, 'Expected four quiz categories');
assert.equal(QUESTIONS.length, 72, 'Expected 72 starter questions');
const ids = new Set();
for (const question of QUESTIONS) {
  assert.ok(question.id && !ids.has(question.id), `Duplicate/missing question id: ${question.id}`);
  ids.add(question.id);
  assert.ok(CATEGORIES.some(category => category.id === question.category), `Unknown category in ${question.id}`);
  assert.ok(typeof question.q === 'string' && question.q.trim(), `Missing question text: ${question.id}`);
  assert.equal(question.a.length, 4, `Question ${question.id} must have four options`);
  assert.ok(question.correct >= 0 && question.correct < 4, `Invalid correct answer: ${question.id}`);
  assert.ok(question.why && question.ref, `Question ${question.id} needs an explanation and reference note`);
}
for (const category of CATEGORIES) {
  const count = QUESTIONS.filter(question => question.category === category.id).length;
  assert.equal(count, 18, `Expected 18 questions in ${category.id}, got ${count}`);
}
console.log(`OK: ${QUESTIONS.length} questions, ${CATEGORIES.length} categories, unique IDs and valid answers.`);
