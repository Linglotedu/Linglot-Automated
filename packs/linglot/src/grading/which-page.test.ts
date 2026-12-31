import { describe, expect, it } from "vitest";
import { whichPage } from "./which-page.js";

/** Made-up pages; 12 and 20 are worded alike. */
const BOOK = [
  { page: 10, tasks: "Write the past simple of these verbs.\nComplete the sentences with the correct verb.\nMatch the postcards to the towns." },
  { page: 11, tasks: "Complete the sentences with the correct verb.\nLook at the timetable and answer the questions about the ferry.\nWrite an email to your cousin." },
  { page: 12, tasks: "Read the article quickly. Which title is best?\nRead the article again and choose the correct answer." },
  { page: 20, tasks: "Read the article quickly. Which title is best?\nRead the article again and choose the correct answer." },
  { page: 21, tasks: "" },
];

describe("whichPage", () => {
  it("tells a page by its instructions when the photo leaves its number out, a neighbour's first words included", () => {
    expect(whichPage({ printed: null, tasks: ["Write the past simple of these verbs.", "Complete the sentences with the correct verb.", "Match the postcards to the", "Look at the"] }, BOOK).sure).toBe(10);
  });

  it("tells it from a photo of its upper half, when no other page has those instructions together", () => {
    // Page 14 is short, so it is more like the little that is seen; it has only one of the two.
    const book = [...BOOK, { page: 13, tasks: "Complete the sentences with the correct verb.\nComplete the sentences with the correct form of the verbs in Exercise 1.\nRead the first lines of the story and look at the picture.\nFind five time expressions.\nPlan your own story.\nWrite it." }, { page: 14, tasks: "Complete the sentences with the correct form of the verbs in brackets." }];
    expect(whichPage({ printed: null, tasks: ["Complete the sentences with the correct verb.", "Complete the sentences with the correct form of the verbs in"] }, book).sure).toBe(13);
  });

  it("takes the printed number between pages worded alike, and without one says which they are", () => {
    const tasks = ["Read the article quickly. Which title is best?", "Read the article again and choose the correct answer."];
    expect(whichPage({ printed: 20, tasks }, BOOK).sure).toBe(20);
    const seen = whichPage({ printed: null, tasks }, BOOK);
    expect(seen.sure).toBeUndefined();
    expect(seen.maybe.slice(0, 2).sort()).toEqual([12, 20]);
  });

  it("is not sure when the number says one page and the words another, or when one exercise is all there is to see", () => {
    expect(whichPage({ printed: 12, tasks: ["Write the past simple of these verbs.", "Match the postcards to the towns."] }, BOOK)).toEqual({ maybe: expect.arrayContaining([12, 10]) as number[] });
    expect(whichPage({ printed: null, tasks: ["Complete the sentences with the correct verb."] }, BOOK).sure).toBeUndefined();
  });

  it("finds nothing for a sheet that is not from the book", () => {
    expect(whichPage({ printed: null, tasks: ["Khoanh tròn đáp án đúng"] }, BOOK)).toEqual({ maybe: [] });
    expect(whichPage({ printed: 10, tasks: ["Khoanh tròn đáp án đúng"] }, BOOK).sure).toBeUndefined();
    expect(whichPage({ printed: 10, tasks: [] }, [])).toEqual({ maybe: [] });
  });

  it("tells a page of another book, of whose instructions no page has half, from one that is only hard to tell", () => {
    const book = [{ page: 34, tasks: "Cross out the word in the wrong place.\nChoose the correct options to complete the sentences.\nWrite about your own plans for the summer." }, { page: 35, tasks: "Look at the map and find the river." }];
    expect(whichPage({ tasks: ["Read the examples, then finish the rules.", "Put the words in brackets in their right place.", "Match the phrases to their meanings."] }, book).foreign).toBe(true);
    expect(whichPage({ tasks: ["Choose the correct options to complete the sentences.", "Write about your own plans for the summer.", "Talk to your partner."] }, book).foreign).toBeUndefined();
    expect(whichPage({ tasks: ["Read the examples, then finish the rules."] }, book).foreign).toBeUndefined();
  });
});
