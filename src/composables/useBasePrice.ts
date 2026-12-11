import type { PriceHistoryEntry, PriceHistoryType } from "@/scripts/api.types";
import type { GameObject } from "@/types/gameDataTypes";
import { computed, toValue, type MaybeRefOrGetter } from "vue";

export function useBasePrice(
    gameObject: MaybeRefOrGetter<GameObject>,
    priceHistory: MaybeRefOrGetter<PriceHistoryType>,
) {
    return computed(() => {
        const obj = toValue(gameObject)
        const priceEntry = toValue(priceHistory)

        // if (!priceEntry || !priceEntry.base_price) {
        //     return
        // }

        // if (!('price' in obj)) {
        //     return
        // }

        const result = {
            token: obj.price?.token,
            tokens: priceEntry?.base_price?.tokens,
            currency: priceEntry?.base_price?.currency ?? obj.price?.base.currency,
            price: priceEntry?.base_price?.price ?? obj.price?.base.amount,
            dailyGoals: obj.price?.daily_goals,
        }
        if (['Token_Event_Common', 'Token_Event_Rare'].includes(result.token)) {
            result.token = null
        }
        if (result.currency == 'Lotto') {
            result.currency = null // hide "Lotto" prices
        }
        return result
    })
}
