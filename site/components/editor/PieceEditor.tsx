import { GameIconImage } from "../GameIconImage";
import { memo, useMemo, useState } from "react";
import { Search, Trash2, X } from "lucide-react";
import { equipItem, wornCombinations, type EquipmentChoice } from "@/domain/equipment";
import type { HeroItemSample, HeroItemSource } from "@/domain/hero-insights";
import { itemMap, season, unitMap } from "@/data";
import { itemReference } from "@/data/item-reference";
import type { Item, Piece } from "@/domain/types";
import { EditorGearRecommendations } from "../EditorGearRecommendations";
import { ItemIcon } from "../ItemIcon";
import { Stars } from "../Glyphs";
import { equipmentRecipes, ITEM_GROUPS, cellName } from "./editor-shared";

export const PieceEditor = memo(function PieceEditor({
  piece,
  commonItems,
  gearSource,
  onChange,
  onCraft,
  onRemove,
}: {
  piece: Piece;
  commonItems?: HeroItemSample[];
  gearSource?: HeroItemSource;
  onChange: (change: Partial<Piece>) => void;
  onCraft: (name: string) => void;
  onRemove: () => void;
}) {
  const [itemQuery, setItemQuery] = useState("");
  const [itemTab, setItemTab] = useState<"recommendations" | "component" | "completed" | "special">();
  const tab = itemTab ?? (gearSource ? "recommendations" : "component");
  const [inspectItem, setInspectItem] = useState<Item>();
  const [replaceItem, setReplaceItem] = useState<Item>();
  const unit = unitMap.get(piece.unitId)!;
  const needle = itemQuery.trim();
  const available = useMemo(() => season.items.map(item => ({
    item, choice: equipItem(piece.items, item, equipmentRecipes),
  })), [piece.items]);
  const groups = ITEM_GROUPS.map(group => ({
    ...group,
    items: available.filter(({ item, choice }) => item.category === group.id &&
      (needle ? (item.name.includes(needle) || choice?.result?.name.includes(needle)) :
        tab === "special" ? !["component", "completed"].includes(group.id) : group.id === tab)),
  })).filter(group => group.items.length);
  const hasRecipePreview = groups.some(group => group.items.some(({ choice }) => !!choice?.result));
  const wornRecipes = wornCombinations(piece.items, equipmentRecipes);
  function applyChoice(choice: EquipmentChoice) {
    setReplaceItem(undefined);
    onChange({ items: choice.items });
    if (choice.result) onCraft(choice.result.name);
  }
  function pickEquipment(item: Item, choice = equipItem(piece.items, item, equipmentRecipes)) {
    if (choice) applyChoice(choice);
    else setReplaceItem(item);
  }
  const preview = inspectItem ? equipItem(piece.items, inspectItem, equipmentRecipes)?.result : undefined;
  const recipe = (item: Item) =>
    item.components?.length
      ? item.components.map((id) => itemMap.get(id)?.name ?? id).join(" + ")
      : "基础散件";
  return (
    <section className={`piece-editor cost-${unit.cost}`} aria-label="棋盘上的棋子">
      <header className="piece-head">
        <GameIconImage src={unit.image} alt="" width={40} height={40} decoding="async" />
        <span>
          <strong>{unit.name}</strong>
          <small>{cellName(piece.position)}</small>
        </span>
        <button type="button" className="btn danger ghost sm" onClick={onRemove} title="移除（Delete）">
          <Trash2 size={14} aria-hidden />
          移除
        </button>
      </header>
      <div className="segmented stars-control" role="group" aria-label="星级">
        {([1, 2, 3] as const).map((stars) => (
          <button
            type="button"
            key={stars}
            aria-pressed={piece.stars === stars}
            aria-label={`${stars} 星`}
            onClick={() => onChange({ stars })}
          >
            <Stars count={stars} size={16} />
          </button>
        ))}
      </div>
      <div className="item-slots" role="group" aria-label={`${unit.name}的装备`}>
        {[0, 1, 2].map((index) => {
          const id = piece.items[index];
          const item = id ? itemMap.get(id) : undefined;
          return id ? (
            <button
              type="button"
              key={index}
              className="item-slot is-filled"
              aria-label={replaceItem ? `用${replaceItem.name}替换${item?.name ?? id}` : `卸下${item?.name ?? id}`}
              title={replaceItem ? `替换${item?.name ?? id}` : `卸下${item?.name ?? id}`}
              onClick={() => replaceItem
                ? applyChoice({ items: piece.items.map((worn, i) => i === index ? replaceItem.id : worn) })
                : onChange({ items: piece.items.filter((_, i) => i !== index) })}
            >
              <ItemIcon item={item} size={28} />
              <span>{item?.name ?? id}</span>
              {!replaceItem && <X size={12} className="slot-x" aria-hidden />}
            </button>
          ) : (
            <span key={index} className="item-slot">
              空槽
            </span>
          );
        })}
      </div>
      <div className="editor-equip-preview" data-has-recipe={hasRecipePreview || undefined} role="status">
        {replaceItem ? <>
          <ItemIcon item={replaceItem} size={19} /><span>用{replaceItem.name}替换哪个装备？</span>
          <button type="button" className="btn ghost sm" onClick={() => setReplaceItem(undefined)}>取消</button>
        </> : preview && <>
          <ItemIcon item={preview} size={19} /><span className="editor-equip-result">合成{preview.name}</span>
        </>}
      </div>
      {wornRecipes.length > 0 && (
        <div className="worn-recipes" role="group" aria-label="已装备散件可合成">
          {wornRecipes.map(choice => (
            <button type="button" key={choice.result.id} className="btn secondary sm"
              title={itemReference.items[choice.result.id]?.description || recipe(choice.result)} onClick={() => applyChoice(choice)}>
              <ItemIcon item={choice.result} size={20} />
              合成{choice.result.name}
            </button>
          ))}
        </div>
      )}
      {available.length > 0 && (
        <div className="item-picker">
          <label className="search-field sm">
            <Search size={14} aria-hidden />
            <input
              type="search"
              aria-label="搜索装备"
              placeholder="搜索装备"
              value={itemQuery}
              onChange={(event) => setItemQuery(event.target.value)}
            />
          </label>
          {!needle && <div className="editor-item-tabs" role="group" aria-label="装备分类">
            {gearSource && <button type="button" aria-pressed={tab === "recommendations"}
              onClick={() => setItemTab("recommendations")}>推荐</button>}
            {([["component", "散件"], ["completed", "成装"], ["special", "特殊装"]] as const).map(([id, name]) =>
              <button key={id} type="button" aria-pressed={tab === id} onClick={() => setItemTab(id)}>{name}</button>)}
          </div>}
          {tab === "recommendations" && !needle && gearSource
            ? <EditorGearRecommendations unit={unit} items={commonItems ?? []} gearSource={gearSource}
                onEquip={pickEquipment} onApplyBuild={ids => applyChoice({ items: [...ids] })} />
            : <div className="item-groups">
            {groups.map((group) => (
              <div key={group.id}>
                {(needle || tab === "special") && <p className="menu-label">{group.label}</p>}
                <div className="item-options">
                  {group.items.map(({ item, choice }) => (
                    <button
                      type="button"
                      key={item.id}
                      aria-label={choice?.result ? `${item.name}，合成${choice.result.name}` : item.name}
                      title={`${item.name}${choice?.result ? " → " + choice.result.name : ""}：${itemReference.items[(choice?.result ?? item).id]?.description || recipe(choice?.result ?? item)}`}
                      onPointerEnter={() => setInspectItem(item)}
                      onPointerLeave={() => setInspectItem(undefined)}
                      onFocus={() => setInspectItem(item)}
                      onBlur={() => setInspectItem(undefined)}
                      onClick={() => pickEquipment(item, choice)}
                    >
                      <ItemIcon item={item} size={24} />
                      <span className="item-option-copy">
                        <span>{item.name}</span>
                        {choice?.result && <small>→ {choice.result.name}</small>}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            ))}
            {!groups.length && <p className="menu-empty">没有匹配的装备。</p>}
          </div>}
        </div>
      )}
    </section>
  );
});
