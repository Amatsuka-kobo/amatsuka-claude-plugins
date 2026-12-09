## 観点

`design.md`・`spec.md`・実装の相互整合、ARCHITECTURE との乖離、ドキュメント更新漏れを確認する。

- `design.md` の方針・機能単位および `spec.md`・`cases.md` の記述と、実装の振る舞いが過不足なく一致することを確認する。
- `design.md` が `discussion.md` の「状態: 決定」の論点と整合していることを確認し、合意が黙って覆されていれば severity high で指摘する。
- ARCHITECTURE のドメインマップと実装の乖離を確認する。実装を誤解させる乖離は medium、記述が古いだけなら low とする。契約の ARCHITECTURE が「なし」のときはこの確認を飛ばす。
- README や API ドキュメントなど、今回の変更に伴って更新すべき文書の漏れがないことを確認する。
