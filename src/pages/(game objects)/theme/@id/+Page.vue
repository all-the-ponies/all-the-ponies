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


const pageContext = usePageContext()
const data = useData<Data>()
const rawPriceHistory = computed(() => data.priceHistory)
const priceHistory = computed(() => {
    if (!rawPriceHistory.value) {
        return []
    }
    
    return rawPriceHistory.value.price_history.filter(item => !item.hidden)
})

const theme = computed(() => data.theme)

const basePrice = useBasePrice(theme, rawPriceHistory)

const name = computed(() => {
    let name = translateName(theme.value).value
    return name
})

const fortuneShopData = computed(() => getFortuneShopData(theme.value?.id))

</script>

<template>
    <Config :title="name" description=""></Config>

    <div>
        <back-button fallback="/search/themes" />
        <div v-if="theme === null">
            Theme {{ pageContext.routeParams.id }} not found
        </div>
        <template v-else>
            <ObjectPage :gameObject="theme">
                <template #image-right>
                    <InventoryAddButton :gameObject="theme.id"></InventoryAddButton>
                </template>
                <template #image-right-bottom>
                    <img v-if="theme.quest" src="@/assets/images/ui/icons/themes/theme-quest.png" alt="Quest bonus">
                    <img v-if="theme.music" src="@/assets/images/ui/icons/themes/theme-music.png" alt="Quest bonus">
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
                                <td>{{ $t('location.town') }}</td>
                                <td>{{ $t(LOCATIONS[theme.location].string) }}</td>
                            </tr>
                            <tr v-if="theme.shop_bonus">
                                <td>{{ $t('game_object.theme.shop_bonus') }}</td>
                                <td>
                                    <CurrencyImage object="Bits">+{{ theme.shop_bonus }}%</CurrencyImage>
                                </td>
                            </tr>
                        </tbody>
                    </table>
                </template>
            </ObjectPage>
            <section class="section" v-if="priceHistory.length">
                <h2 class="h2">{{ $t('price_history.title') }}</h2>
                <PriceHistory :object="theme.id" :priceHistory="priceHistory"></PriceHistory>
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
