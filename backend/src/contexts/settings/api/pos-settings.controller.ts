import { Body, Controller, Get, Patch, Req, UseGuards } from "@nestjs/common";
import type { Request } from "express";
import { GetPosSettingsHandler } from "../application/queries/get-pos-settings.handler";
import { UpdatePosSettingsHandler } from "../application/commands/update-pos-settings.handler";
import { UpdatePosSettingsDto } from "./dto/update-pos-settings.dto";
import { JwtAuthGuard } from "../../identity-access/api/guards/jwt-auth.guard";
import { PermissionsGuard } from "../../identity-access/api/guards/permissions.guard";
import { RequirePermission } from "../../identity-access/api/guards/require-permission.decorator";
import type { AuthenticatedUser } from "../../identity-access/api/types";
import type { PosSettings } from "../domain/pos-settings.aggregate";
import { PERMISSION } from "../../identity-access/domain/permission";

@Controller("pos-settings")
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class PosSettingsController {
  constructor(
    private readonly getSettings: GetPosSettingsHandler,
    private readonly updateSettings: UpdatePosSettingsHandler
  ) {}

  // كل مستخدم مسجّل دخول يقدر يقرأ الإعدادات (بيُستخدم قيمها في شاشات تانية - أجر الساعة الافتراضي في
  // شاشة تسجيل دخول السائق مثلًا) - القراءة مش حساسة، التعديل بس محتاج صلاحية
  @Get()
  @RequirePermission(PERMISSION.POS_SETTINGS_VIEW, PERMISSION.POS_SETTINGS_MANAGE)
  async get() {
    return toPublic(await this.getSettings.execute());
  }

  // أنواع الطلب المتاحة في شاشة الكاشير - أي مستخدم مسجّل دخول (الكاشير مش لازم يكون معاه صلاحية الإعدادات)
  @Get("order-types")
  async orderTypes() {
    const settings = await this.getSettings.execute();
    return { dineInEnabled: settings.dineInEnabled };
  }

  @Patch()
  @RequirePermission(PERMISSION.POS_SETTINGS_MANAGE)
  async update(@Body() dto: UpdatePosSettingsDto, @Req() req: Request & { user: AuthenticatedUser }) {
    return toPublic(await this.updateSettings.execute({ ...dto, updatedBy: req.user.id }));
  }
}

function toPublic(settings: PosSettings) {
  return {
    shiftVarianceAckThresholdEgp: settings.shiftVarianceAckThresholdEgp,
    driverSettlementVarianceAckThresholdEgp: settings.driverSettlementVarianceAckThresholdEgp,
    driverHourlyRateEgp: settings.driverHourlyRateEgp,
    paymentAdjustmentHighThresholdEgp: settings.paymentAdjustmentHighThresholdEgp,
    productionVarianceAlertPercent: settings.productionVarianceAlertPercent,
    whatsappBotEnabled: settings.whatsappBotEnabled,
    smsConfirmationsEnabled: settings.smsConfirmationsEnabled,
    smsRatingRequestsEnabled: settings.smsRatingRequestsEnabled,
    onlineOrderingEnabled: settings.onlineOrderingEnabled,
    dineInEnabled: settings.dineInEnabled,
    loyaltyPointsPerEgp: settings.loyaltyPointsPerEgp,
    updatedBy: settings.updatedBy,
    updatedAt: settings.updatedAt,
  };
}
