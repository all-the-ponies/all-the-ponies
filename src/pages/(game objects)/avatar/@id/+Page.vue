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
import type { AvatarType, DecorType } from '@/types/gameDataTypes';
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


const pageContext = usePageContext()
const data = useData<Data>()
const rawPriceHistory = computed(() => data.priceHistory)
const priceHistory = computed(() => {
    if (!rawPriceHistory.value) {
        return []
    }
    
    return rawPriceHistory.value.price_history.filter(item => !item.hidden)
})

const avatar = computed(() => data.avatar)

const basePrice = useBasePrice(avatar, rawPriceHistory)

const name = computed(() => {
    let name = translateName(avatar.value).value
    return name
})

const pony = computed(() => getObject(avatar.value?.pony, 'pony'))

const fortuneShopData = computed(() => getFortuneShopData(avatar.value?.id))

</script>

<template>
    <Config :title="name" description=""></Config>

    <div>
        <back-button fallback="/search/avatars" />
        <div v-if="avatar === null">
            Decor {{ pageContext.routeParams.id }} not found
        </div>
        <template v-else>
            <ObjectPage :gameObject="avatar">
                <template #image-right>
                    <InventoryAddButton :gameObject="avatar.id"></InventoryAddButton>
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
                                <td>{{ $t('game_object.profile_decorations.is_default') }}</td>
                                <td>{{ avatar.is_default }}</td>
                            </tr>
                            <tr v-if="avatar.animated">
                                <td>{{ $t('game_object.profile_decorations.avatar.animated') }}</td>
                                <td>{{ avatar.animated }}</td>
                            </tr>
                            <tr v-if="pony != null">
                                <td>{{ $t('game_object.pony.pony') }}</td>
                                <td>
                                    <Link
                                        class="link"
                                        :href="`/pony/${pony.id}`"
                                    >
                                        {{ translateName(pony) }}
                                    </Link>
                                </td>
                            </tr>
                        </tbody>
                    </table>
                </template>
            </ObjectPage>
            <section class="section" v-if="priceHistory.length">
                <h2 class="h2">{{ $t('price_history.title') }}</h2>
                <PriceHistory :object="avatar.id" :priceHistory="priceHistory"></PriceHistory>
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
