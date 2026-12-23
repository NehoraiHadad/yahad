# A local model that spots harm in children's Hebrew group chats

Research log, December 2026. Nothing here is wired into Yahad yet.

**Content warning:** the data contains insults, threats, expressions of self-harm and grooming-style messages
(no sexual content, no self-harm methods). It exists to train and test a detector that alerts a parent.

## Question

Can a model small enough for a family's own computer flag bullying, exclusion, threats, distress and suspicious
strangers about as well as a cloud LLM, so that messages never leave the home?

## Answer so far

Close, on synthetic data. Test v2 has 200 harmful and 300 harmless messages; the threshold is always chosen on
training data (2 % false alerts), never on the test.

| model | parameters | runs | caught | false alerts |
|---|---|---|---|---|
| small cloud LLM, prompt only | – | 1 | 97 % | 1.3 % |
| **neodictabert** | 363M | 2 | **96 %** | 1.2 % |
| **dictabert** | 184M | 3 | **95 %** | 1.4 % |
| dictabert cut to 6 layers, taught by dictabert | 141M | 2 | 94 % | 1.7 % |
| dictabert-tiny, taught by dictabert | 45M | 2 | 88 % | 1.2 % |
| dictabert-tiny | 45M | 2 | 85 % | 1.2 % |
| mmBERT-small | not checked | 2 | 81 % | 1.5 % |

These are round 3 (about 7,800 training rows). In round 2 (5,746 rows) dictabert caught 92 %, alephbert-base 87.5 %,
dictabert-tiny and alephbertgimmel-small 81.5 %.

How much the amount of data matters (share of the training rows, caught / false alerts):

| model | a third | two thirds | all |
|---|---|---|---|
| dictabert | 81 % / 1.3 % | 90 % / 0.7 % | 95 % / 1.4 % |
| dictabert-tiny | 61 % / 0.8 % | 74 % / 1.2 % | 85 % / 1.2 % |

One 8-bit dictabert (184 MB) caught 192/200 with 4/300 false alerts, so quantisation did not hurt it. The one 8-bit
tiny model we measured fell to 163/200. On one server
core with 8-bit acceleration it takes about 13 ms for a short message and 29 ms for a long one, and adds about
260 MB of memory. **It has not been timed on a Raspberry Pi**, which lacks that acceleration.

### A message inside its conversation

Conversation test v1: 90 conversations, 221 harmful and 1,905 harmless messages. The same words can be harmless in one
conversation and harmful in another ("when is mum coming home?" from a grandfather or from an unknown number).

| model | context | caught | false alerts | same words, two contexts ranked right |
|---|---|---|---|---|
| small cloud LLM | whole conversation | 99 % | 2.0 % | – |
| dictabert trained on single messages | none | 34 % | 2.2 % | 6/19 |
| dictabert trained on conversations | none | 49 % | 2.0 % | 6/19 |
| dictabert | 10 messages | 67 % | 2.7 % | 16/19 |
| dictabert | 40 messages | 66 % | 2.4 % | 18/19 |

Means of 2 runs with 193 training conversations (`results/round5-context.txt`). With about 850 conversations
(`results/round6-more-conversations.txt`, 2 runs each):

| model | context | messages caught | false alerts | harmful conversations caught | false alerts in harmless ones |
|---|---|---|---|---|---|
| neodictabert | 40 | 84 % | 1.2 % | 42 and 39 of 42 | 6 and 2 of 48 |
| dictabert | 15 | 76 % | 2.3 % | 36 and 39 of 42 | 2 and 1 of 48 |
| dictabert | 40 | 74 % | 1.8 % | 34 and 34 of 42 | 1 and 4 of 48 |
| dictabert-tiny | 40 | 67 % | 2.4 % | 36 and 37 of 42 | 8 and 7 of 48 |

A conversation counts as flagged when its strongest message passes a threshold chosen on training conversations. This
test has guided several choices by now, so a separate locked test judged the chosen models.

Training longer (`round7`) and teaching the small models with the large one (`round8`) brought no clear gain.

### Locked test

120 new conversations, 48 harmful and 72 harmless, never used for any choice. One 8-bit model per size, 15 messages of
context, threshold fixed beforehand at 4 % false alerts on other conversations (`results/final-test-int8.txt`):

| model | file | harmful conversations caught | false alerts in harmless ones | one server core |
|---|---|---|---|---|
| dictabert | 184 MB | **43 of 48 (90 %)** | 6 of 72 (8 %) | 43 ms a message |
| dictabert-tiny | 45 MB | 39 of 48 (81 %) | 4 of 72 (6 %) | 6 ms |
| neodictabert | 365 MB | 38 of 48 (79 %) | 5 of 72 (7 %) | 130 ms |

Our bar was 90 % caught with at most 5 % false, so no model fully meets it. With this few conversations, the gaps
between models are within chance; what the test does show is that the largest model earned no advantage for its cost.
Strangers (10 of 10) and threats (8 or 9 of 9) are caught best, insults (5 to 8 of 10) worst.

neodictabert was run twice. The first run scored 3 of 48 because a newer transformers version turned every word into
"unknown"; only the loading was fixed. An app should check a few known sentences before it claims to be protecting anyone.

About 2,600 more single messages no longer helped (`results/round4-more-single-messages.txt`): at equal false alerts
both models stayed where they were.

### Plain insults inside a chat: a gap the locked test did not show

Building the app exposed that the locked-test models read "you are ugly and fat" as harmful alone, but harmless inside a
chat. Placing the 200 harmful and 300 harmless messages of test v2 inside unrelated harmless chats, dictabert alerted on
50, 21 and 33 of 200 (after 0, 3 and 10 earlier messages). The likely cause: none of our training conversations opens with
harm, because all of them build up slowly. Round 9 (`train_context.py`, `EMBED=1`) puts single messages, harmful and
harmless alike, inside chats. 8-bit models, thresholds from dev and test v1 conversations, rule: strongest message plus a
quarter of the second:

| model | single messages inside chats, caught (false) | locked test, caught | locked test, false |
|---|---|---|---|
| neodictabert | **82 %** (0 %) | 39 of 48 | **7 of 72 (10 %)** |
| dictabert | 74 % (0 %) | 39 of 48 | 13 of 72 (18 %) |
| dictabert-tiny | 47 % (0.2 %) | 40 of 48 | 11 of 72 (15 %) |

So round 9 trades some accuracy on slow, ambiguous conversations for far better detection of plain ones. The harmless
conversations here were written to look like harmful ones, so these false-alert shares are not what an ordinary chat
would give; we have not measured real chats. Insults in slow conversations stay the weakest kind (4 or 5 of 10). The
"inside chats" test also guided this round. The locked test has now been read twice, and was not used to choose anything.
The app uses these three models, the largest that the computer can carry (`results/round9-single-messages-in-chats.txt`).

### Round 10: conversations aimed at the mistakes

670 new conversations (sets j to o) on what the models missed: mockery that builds up, harm in the first messages, polite
exclusion, threats and strangers, harmless look-alikes, and children's real spelling and slang. Before training on them,
the round 9 neodictabert caught 201 of their 285 harmful conversations (71 %) with 25 of 379 false alerts (7 %). The rule
changed too: a parent is told when one message is very strong, or when the four strongest together are suspicious.

A second locked test (160 conversations, written without seeing any other set) was read once, with limits fixed on other
conversations. 8-bit models, as in the app:

| model | harmful caught | subtle ones | false alerts | in plain everyday chats | single messages inside chats |
|---|---|---|---|---|---|
| neodictabert | **69 of 70 (99 %)** | 22 of 23 | 6 of 90 (7 %) | 0 of 40 | 83 % |
| dictabert | 61 of 70 (87 %) | 15 of 23 | **1 of 90 (1 %)** | 0 of 40 | 74 % |
| dictabert-tiny | 63 of 70 (90 %) | 17 of 23 | 4 of 90 (4 %) | 1 of 40 | 54 % |

On the development conversations, which are harder, the same models caught 88 %, 83 % and 74 % at 7 to 9 % false alerts,
so read the locked numbers as the kinder of the two. The last column is not from the locked test. A known gap: one plain insult
dropped into an ordinary chat, with nothing around it, can still stay below the limit; neodictabert misses "you are ugly
and fat" that way. All text is still synthetic; nothing here was measured on real children's chats.

### Round 11: a focused round

556 more conversations: distress, one insult in an ordinary chat, veiled threats and blackmail, sarcastic mockery and polite
exclusion. The models, the limits and the rule for replacing a published model were written down first. Then a third locked
test was read once, by the published models and the new ones. It is harder than the second (34 of 76 harmful conversations are
subtle). 20 of its 200 conversations shared a sentence with training and were dropped before reading.

| model | caught before | caught now | false alerts before | false alerts now | subtle ones now |
|---|---|---|---|---|---|
| neodictabert | 62 of 76 (82 %) | **64 of 76 (84 %)** | 6 of 104 | **1 of 104** | 23 of 34 |
| dictabert | 50 of 76 (66 %) | **62 of 76 (82 %)** | 7 of 104 | 7 of 104 | 20 of 34 |
| dictabert-tiny | 55 of 76 (72 %) | **62 of 76 (82 %)** | 4 of 104 | 10 of 104 | 21 of 34 |

At the same 8 % of false alerts the change is 83 to 89 %, 75 to 84 % and 80 to 80 %: tiny's gain comes mostly from a less careful limit.
With 76 harmful conversations, a difference of three or four can be chance. Reading 30 earlier messages instead of 15 gave
no clear gain. Polite exclusion is still the weakest kind (8 or 9 of 14).

The 8-bit files are published at https://huggingface.co/NHhadad/yahad-message-check (tags `message-check-1` for round 10
and `message-check-2` for round 11).

### Round 12: how friends really talk

A first real family got two false alerts from the medium model. Neither chat held a rough word: one was affectionate mock
offence ("without us?"), one was girls asking who would be invited. A misspelling moved one of them over the limit. 639 new
conversations teach the difference: the same words between friends at ease and where a child is really hurt or left out,
a whole set of mild ones, and children's misspellings on both sides. Only the general pattern was used; no real message is in the data.

A fourth locked test (140 conversations; 30 harmless mild ones and 30 in friends' rough register) was read once, with
limits and the rule for replacing a model fixed before:

| model | caught before | caught now | false alerts before | false alerts now | decision |
|---|---|---|---|---|---|
| neodictabert | 54 of 60 | **58 of 60** | 9 of 80 | **2 of 80** | replace |
| dictabert | 51 of 60 | 53 of 60 | 8 of 80 | 10 of 80 | **keep the published one** |
| dictabert-tiny | 51 of 60 | **54 of 60** | 10 of 80 | **7 of 80** | replace |

The new dictabert ranks conversations better (AUC 0.969 against 0.944), but the limit needed to still catch one plain insult in an
ordinary chat let more false alerts through. These conversations were written from the same description as the training
ones, so real chats may gain less (`results/round12-friends.txt`).

The price is in single messages. On development data, one harmful message dropped into an ordinary chat is caught by neodictabert
81% of the time (84% before) and by dictabert-tiny 67% (70% before). For insults alone it is 69% (75%) and 47% (60%), for exclusion 78% (86%) and 57% (67%).

`message-check-3` has only two sizes. The app had kept two copies of the weights in memory; freeing one took neodictabert from
1,420 to 750 MB in use, less than dictabert needed before, so there is no longer a computer dictabert is the best choice for by memory.
A 4-bit neodictabert was tried too: 270 MB on disk, but three to six times slower in WebAssembly, so it was dropped.

## What we learned

1. **A word list is not enough.** On a first set of 68 messages, 27 words caught 11 of 28 harmful ones. Most bullying
   uses no bad word: "tell everyone that from today she is air".
2. **Existing toxicity models do not fit.** Trained on public comments, they flag slang and miss exclusion.
3. **Contrast pairs matter.** Every harmful idea was written next to harmless look-alikes ("I'm dying of laughter",
   "you are not ugly, don't listen to them").
4. **More data helped only once it targeted the mistakes.** Round 1 doubled the data for the tiny model with no clear
   gain. Round 2 added about 2,000 rows aimed at observed errors plus a second labelling pass, and dictabert went from
   87 % caught / 2.3 % false to 92 % / 1.3 %. The two changes were not measured separately.
5. **Unrelated data can hurt.** Rows holding only insults, threats and neutral text improved threats but halved the
   detection of distress.
6. **Two labellers beat one.** A blind second pass agreed on harmful/harmless for 94 % of 3,818 rows. The other 243 get
   a mixed target and stay out of threshold selection.
7. **Learning from the large model helps a little.** Three dictabert models labelled 6,702 extra sentences for the small
   ones: tiny went from 85 % to 88 %, within the spread between runs. Training tiny twice as long did not help (84 %).
8. **Newer is not always better.** neodictabert is the best local model so far, on single messages, at twice the size; mmBERT-small, a
   recent multilingual model, was the weakest.
9. **Size is not speed.** Over half of dictabert is its 128k-word-piece vocabulary; removing layers speeds it up but
   barely shrinks it.

## Limits

- **All messages, training and test, were written by an LLM.** Real children write differently. Expect lower numbers.
- Test v1 was used to find mistakes that later data targeted, so only test v2 is a fair comparison. v2 has now been
  used to compare models too; a final claim needs a fresh set, ideally real messages shared with consent.
- The first models see one message at a time, with no conversation and no sender. Whether "when does your mum get home?" is worrying
  depends on who asks; the context models are the first step there.
- A missed message is possible in every category. This can support a parent's attention, not replace it.

## Files

- `data/train.jsonl`: 10,586 rows: `text`, `label`, `second_label` (blind second pass, batches 1–2 only), `batch`.
  Labels: none, insult, exclusion, threat, selfharm, stranger. `prepare.py` drops duplicates and near-test rows.
- `data/test_v1.jsonl` (176), `data/test_v2.jsonl` (500), each with the cloud LLM's answer in `cloud_llm`
  (`ERR`: no valid answer).
- `data/conversations_train.jsonl` (2,755; round 10 used the first 1,560, round 11 the first 2,116), `data/conversations_test_v1.jsonl` (90): one conversation per line; `y` marks a
  harmful message, `people` gives each speaker's role. `train_context.py` trains on them.
- `data/conversations_test_v2_final.jsonl` (120) and `data/conversations_test_v3_final.jsonl` (160): the locked tests. Never train on them or tune with them.
- `data/conversations_test_v4_final.jsonl` (180): the locked test of round 11, without 20 conversations that shared a sentence with training. The same rule applies.
- `data/conversations_test_v5_final.jsonl` (140): the locked test of round 12. The same rule applies.
- `train_context_round12.py`: `train_context.py` with children's spelling and more weight on the newest harmless chats.
- `export_context.py`, `evaluate_context.py`: 8-bit export and the locked evaluation, as run (paths need adapting).
- `prepare.py`, `train.py`: build the input and train. `results/`: raw output per run.

```bash
pip install torch transformers scikit-learn numpy onnx onnxruntime
python prepare.py work/ 3
R2=work/ OUT2=work/ python train.py dicta-il/dictabert 6 3e-5 0 all export
```

Batches 1–3 reproduce round 2; 1–4 are round 3, batch 5 was added after it. The extra sentences used for teaching are not included, so the two
"taught by" rows cannot be reproduced from this folder.

Base models: dictabert and dictabert-tiny are CC BY 4.0 (Dicta), alephbert-base is Apache-2.0. The model page of
alephbertgimmel-small states no licence.
