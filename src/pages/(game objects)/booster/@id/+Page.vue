<script setup lang="ts">
import { computed } from 'vue';
import gameData, { getFortuneShopData, getObject, translateName } from '@/scripts/gameData'
import BackButton from '@/components/buttons/BackButton.vue';
import { staticImage } from '@/scripts/common';
import { usePageContext } from 'vike-vue/usePageContext';
import { Config } from 'vike-vue/Config';
import absoluteUrl from '@/scripts/absoluteUrl';
import Link from '@/components/Link.vue';
import { useData } from 'vike-vue/useData';
import type { AvatarFrameType, AvatarType, DecorType } from '@/types/gameDataTypes';
import PriceHistory from '@/components/tables/PriceHistory.vue';
import type { PriceHistoryType } from '@/scripts/api.types';
import ObjectPage from '@/layouts/ObjectPage.vue';
import FortuneShopTable from '@/components/tables/FortuneShopTable.vue';
import CurrencyImage from '@/components/CurrencyImage.vue';
import { createAssetUrl } from '@/scripts/assets';
import { computedAsync } from '@vueuse/core';
import InventoryAddButton from '@/components/buttons/InventoryAddButton.vue';
import { useBasePrice } from '@/composables/useBasePrice';
import type { Data } from './+data';
import { LOCATIONS } from '@/scripts/categories';
import { formatTime, formatTimestamp } from '@/scripts/timeFunctions';


const pageContext = usePageContext()
const data = useData<Data>()
const rawPriceHistory = computed(() => data.priceHistory)
const priceHistory = computed(() => {
    if (!rawPriceHistory.value) {
        return []
    }
    
    return rawPriceHistory.value.price_history.filter(item => !item.hidden)
})

const booster = computed(() => data.booster)

const basePrice = useBasePrice(booster, rawPriceHistory)

const name = computed(() => {
    let name = translateName(booster.value).value
    return name
})

const fortuneShopData = computed(() => getFortuneShopData(booster.value?.id))

</script>

<template>
    <Config :title="name" description=""></Config>

    <div>
        <back-button/>
        <div v-if="booster === null">
            Booster {{ pageContext.routeParams.id }} not found
        </div>
        <template v-else>
            <ObjectPage :gameObject="booster">
                <template #image-right>
                    <!-- <InventoryAddButton :gameObject="path.id"></InventoryAddButton> -->
                </template>
                <template #info>
                    <table class="infobox">
                        <tbody>
                            <tr>
                                <th colspan="2">{{ $t('common.info') }}</th>
                            </tr>
                            <tr v-if="(basePrice.currency && basePrice.price) || (basePrice.token && basePrice.tokens)">
                                <td>{{ $t('common.price') }}</td>
                                <td>
                                    <template v-if="basePrice.token && basePrice.tokens">
                                        <CurrencyImage :object="basePrice.token" is-link>
                                            {{ $n(basePrice.tokens) }}
                                        </CurrencyImage>
                                        <template v-if="basePrice.currency && basePrice.price">
                                            {{}}
                                            {{ $t('common.or').toLocaleLowerCase() }} 
                                            {{}}
                                        </template>
                                    </template>
                                    <CurrencyImage v-if="basePrice.currency && basePrice.price" :object="basePrice.currency">
                                        {{ $n(basePrice.price) }}
                                    </CurrencyImage>
                                </td>
                            </tr>
                            <tr>
                                <td>{{ $t('game_object.booster.multiplier') }}</td>
                                <td>
                                    <CurrencyImage :object="booster.type == 'bits' ? 'Bits' : 'XP'">
                                        x{{ booster.multiplier }}
                                    </CurrencyImage>
                                </td>
                            </tr>
                            <tr>
                                <td>{{ $t('game_object.booster.duration') }}</td>
                                <td>
                                    {{ formatTime(booster.time) }}
                                </td>
                            </tr>
                        </tbody>
                    </table>
                </template>
            </ObjectPage>
            <section class="section" v-if="priceHistory.length">
                <h2 class="h2">{{ $t('price_history.title') }}</h2>
                <PriceHistory :object="booster.id" :priceHistory="priceHistory"></PriceHistory>
            </section>
            <section class="section" v-if="fortuneShopData">
                <h2 class="h2">{{ $t('fortune_shop.title') }}</h2>
                <FortuneShopTable :prices="fortuneShopData.prices"></FortuneShopTable>
            </section>
        </template>
    </div>
</template>

<style lang="css" scoped>

</style>
