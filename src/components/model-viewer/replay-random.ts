/** Start at the first recorded choice and extend the sequence only as needed. */
export function replayRandom(choices: number[], draw: () => number) {
    let index = 0
    return () => {
        if (index === choices.length) choices.push(draw())
        return choices[index++]!
    }
}
